import { geoParams } from './geo.js';
import { randomBytes } from 'node:crypto';
import { realClock, type Clock, type Timeline } from '@callsim/core';
import { REST_PARAMS, TWIML_ATTRS, TWIML_CHILDREN, classify, describeLevel, type Level } from './support.js';
import { describeVerb, parseTwiml, textOf, type TwimlNode } from './twiml.js';
import type { ResolvedOptions } from './options.js';
import type { Webhooks } from './webhooks.js';
import { Recordings, recordingCallbackFrom, recordingFromAttr, type Recording } from './recordings.js';
import type { Call, CallKind, CallStatus, Conference, GatherState, Participant, Party, RingDecision } from './types.js';

const hex = (n: number) => randomBytes(Math.ceil(n / 2)).toString('hex').slice(0, n);
const TERMINAL = new Set<string>(['completed', 'busy', 'no-answer', 'failed', 'canceled']);
const rfc2822 = (ms: number | null) => (ms ? new Date(ms).toUTCString().replace('GMT', '+0000') : null);

export class RestError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: number,
    message: string
  ) {
    super(message);
  }
}

export interface NumberRecord {
  sid: string;
  phoneNumber: string;
  voiceUrl: string | null;
  voiceMethod: string;
  smsUrl: string | null;
}

export class Engine {
  calls = new Map<string, Call>();
  conferences = new Map<string, Conference>();
  conferencesByName = new Map<string, Conference>();
  numbers = new Map<string, NumberRecord>();
  phones = new Map<string, Party>();
  externalParty: Party | null = null;
  restRequests = 0;
  publicUrl: string | null = null;
  readonly recordings: Recordings;
  private recordedConferences = new Set<string>();
  private callListeners = new Set<(type: 'ringing' | 'answered' | 'ended', call: Call) => void>();
  private chains = new Map<string, Promise<void>>();

  constructor(
    readonly options: ResolvedOptions,
    readonly timeline: Timeline,
    readonly webhooks: Webhooks,
    readonly clock: Clock = realClock
  ) {
    this.recordings = new Recordings({ options, timeline, webhooks, clock, ms: (seconds) => this.ms(seconds), baseUrl: () => this.publicUrl });
  }

  ms(seconds: number): number {
    return Math.max(0, seconds * 1000 * this.options.timeScale);
  }

  private serial(key: string, fn: () => Promise<unknown>): Promise<void> {
    const previous = this.chains.get(key) ?? Promise.resolve();
    const next = previous
      .then(fn, fn)
      .then(() => undefined)
      .catch((err: Error) => {
        this.timeline.record('error', `serial ${key}: ${err.message}`);
      });
    this.chains.set(key, next);
    return next;
  }

  onCall(listener: (type: 'ringing' | 'answered' | 'ended', call: Call) => void): () => void {
    this.callListeners.add(listener);
    return () => this.callListeners.delete(listener);
  }

  private emitCall(type: 'ringing' | 'answered' | 'ended', call: Call): void {
    for (const listener of [...this.callListeners]) listener(type, call);
  }

  private markAnswered(call: Call): void {
    if (call.ended || call.status === 'in-progress') return;
    call.status = 'in-progress';
    call.startTime = this.clock.now();
    this.timeline.record('call', `${this.tag(call)} connected`, { callSid: call.sid });
    this.emitCall('answered', call);
  }

  identityOf(call: Call): string | null {
    return call.kind === 'client-leg' ? call.to.slice(7) : null;
  }

  label(call: Call): string {
    if (call.kind === 'pstn-inbound') return `caller ${call.from}`;
    if (call.kind === 'client-leg') return `client ${call.to.slice(7)}`;
    if (call.kind === 'client-outbound') return `client ${call.from.slice(7)} (outbound)`;
    return `leg ${call.to}`;
  }

  tag(call: Call): string {
    return `${this.label(call)} [${call.sid.slice(0, 10)}…]`;
  }

  private partyFor(call: Call): Party | null {
    const identity = this.identityOf(call);
    return identity ? (this.phones.get(identity) ?? null) : this.externalParty;
  }

  makeCall(fields: Partial<Call> & Pick<Call, 'from' | 'to'>): Call {
    const call: Call = {
      sid: this.options.callSidPrefix + hex(34 - this.options.callSidPrefix.length),
      status: 'queued',
      direction: 'outbound-api',
      kind: 'pstn-leg',
      url: null,
      twiml: null,
      method: 'POST',
      statusCallback: null,
      timeoutSec: 60,
      customParams: {},
      created: this.clock.now(),
      startTime: null,
      endTime: null,
      ended: false,
      execToken: 0,
      waiters: new Set(),
      participant: null,
      ringResolve: null,
      ringTimer: null,
      gather: null,
      heard: [],
      seq: 0,
      timers: new Set(),
      ...fields,
    };
    this.calls.set(call.sid, call);
    return call;
  }

  private standardParams(call: Call, extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      AccountSid: this.options.accountSid,
      ApiVersion: '2010-04-01',
      CallSid: call.sid,
      CallStatus: call.status,
      Direction: call.direction,
      From: call.from,
      To: call.to,
      Caller: call.from,
      Called: call.to,
      ...geoParams(call.from, call.to),
      ...extra,
    };
  }

  durationSeconds(call: Call): number {
    if (!call.startTime) return 0;
    return Math.max(0, Math.round(((call.endTime ?? this.clock.now()) - call.startTime) / 1000));
  }

  private waitOrAbort(call: Call, ms: number): Promise<void> {
    return new Promise((resolve) => {
      let timer: unknown = null;
      const done = () => {
        if (timer) this.clock.clearTimeout(timer);
        call.waiters.delete(done);
        resolve();
      };
      call.waiters.add(done);
      if (Number.isFinite(ms)) timer = this.clock.setTimeout(done, ms);
    });
  }

  private abortExec(call: Call): void {
    call.execToken += 1;
    for (const wake of [...call.waiters]) wake();
    if (call.gather) {
      const pending = call.gather;
      call.gather = null;
      pending.resolve(null);
    }
    if (call.participant) this.leaveConference(call.participant, 'aborted').catch(() => undefined);
  }

  private async deliverCallStatus(call: Call, event: string, status: string): Promise<void> {
    const cb = call.statusCallback;
    if (!cb || !cb.events.includes(event)) return;
    const extra: Record<string, unknown> = {
      CallbackSource: 'call-progress-events',
      SequenceNumber: String(call.seq),
      Timestamp: new Date().toUTCString(),
      CallStatus: status,
    };
    call.seq += 1;
    if (TERMINAL.has(status)) {
      extra.CallDuration = String(this.durationSeconds(call));
      extra.Duration = extra.CallDuration;
      if (status === 'completed') extra.SipResponseCode = '200';
      if (status === 'busy') extra.SipResponseCode = '486';
    }
    await this.serial(`call:${call.sid}`, () => this.webhooks.post(cb.url, this.standardParams(call, extra), { method: cb.method, label: `status:${event}` }));
  }

  async endCall(call: Call, status: CallStatus, reason = ''): Promise<void> {
    if (call.ended) return;
    call.ended = true;
    call.status = status;
    call.endTime = this.clock.now();
    if (call.ringTimer) this.clock.clearTimeout(call.ringTimer);
    for (const timer of call.timers) this.clock.clearTimeout(timer);
    call.timers.clear();
    this.stopTranscription(call);
    this.recordings.stopForCall(call.sid, 'call ended');
    if (call.ringResolve) {
      const resolve = call.ringResolve;
      call.ringResolve = null;
      resolve({ action: 'ended' });
    }
    this.timeline.record('call', `${this.tag(call)} ${status}${reason ? ` (${reason})` : ''} after ${this.durationSeconds(call)}s`, { callSid: call.sid, status });
    this.abortExec(call);
    this.partyFor(call)?.onCallEnded?.(call);
    this.emitCall('ended', call);
    await this.deliverCallStatus(call, 'completed', status);
  }

  private async fetchTwiml(call: Call, url: string, method = 'POST', extra: Record<string, unknown> = {}, label = 'twiml'): Promise<TwimlNode | null> {
    let target = url;
    try {
      target = new URL(url, call.url ?? undefined).toString();
    } catch {}
    const response = await this.webhooks.post(target, this.standardParams(call, extra), { method, label });
    if (!response.ok) {
      this.timeline.record('call', `${this.tag(call)} application error (${response.status}) – hanging up`);
      await this.endCall(call, 'completed', 'application error');
      return null;
    }
    const parsed = parseTwiml(response.body);
    call.url = target;
    call.method = method;
    return parsed;
  }

  private async runTwiml(call: Call, root: TwimlNode): Promise<void> {
    const token = ++call.execToken;
    const alive = () => !call.ended && call.execToken === token;
    for (const node of root.children) {
      if (!alive()) return;
      const outcome = await this.runVerb(call, node, alive);
      if (outcome === 'stop') return;
    }
    if (alive()) await this.endCall(call, 'completed', 'end of TwiML');
  }

  private reported = new Set<string>();

  private report(scope: string, subject: string, noun: string, name: string, level: Exclude<Level, 'ok'>, callSid?: string): string {
    const message = `${subject} ${noun} "${name}" ${describeLevel(level)}; ignored`;
    const key = `${scope}|${subject}|${noun}|${name}`;
    if (!this.reported.has(key)) {
      this.reported.add(key);
      const call = callSid ? this.calls.get(callSid) : undefined;
      this.timeline.record('warn', `${call ? `${this.tag(call)} ` : ''}${message}`, { unsupported: { level, subject, noun, name }, ...(callSid ? { callSid } : {}) });
    }
    return message;
  }

  private checkTree(call: Call, node: TwimlNode, parent: string): string | null {
    let first: string | null = null;
    const note = (message: string) => {
      first ??= message;
    };
    const verbLevel = classify(TWIML_CHILDREN[parent], node.name);
    if (verbLevel !== 'ok') {
      const message = this.report(call.sid, `<${parent}>`, 'element', `<${node.name}>`, verbLevel, call.sid);
      if (verbLevel !== 'inert') note(message);
    }
    for (const attr of Object.keys(node.attrs)) {
      const level = classify(TWIML_ATTRS[node.name], attr);
      if (level === 'ok') continue;
      const message = this.report(call.sid, `<${node.name}>`, 'attribute', attr, level, call.sid);
      if (level !== 'inert') note(message);
    }
    if (TWIML_CHILDREN[node.name]) {
      for (const child of node.children) {
        const found = this.checkTree(call, child, node.name);
        if (found) note(found);
      }
    }
    return first;
  }

  checkRest(endpoint: string, form: URLSearchParams | string[]): void {
    const names = Array.isArray(form) ? form : [...new Set(form.keys())];
    const spec = REST_PARAMS[endpoint];
    for (const name of names) {
      const level = classify(spec, name);
      if (level === 'ok') continue;
      const message = this.report('rest', endpoint, 'parameter', name, level);
      if (this.options.strict && level !== 'inert') throw new RestError(400, 20001, `callsim strict: ${message}`);
    }
  }

  private async runVerb(call: Call, node: TwimlNode, alive: () => boolean, parent = 'Response'): Promise<'continue' | 'stop'> {
    this.timeline.record('twiml', `${this.tag(call)} ${describeVerb(node)}`);
    const unsupported = this.checkTree(call, node, parent);
    if (unsupported && this.options.strict) {
      this.timeline.record('error', `${this.tag(call)} strict mode: ${unsupported}`, { callSid: call.sid });
      await this.endCall(call, 'failed', `strict: ${unsupported}`);
      return 'stop';
    }
    const { delays, timeScale } = this.options;
    switch (node.name) {
      case 'Say':
        call.heard.push({ kind: 'say', text: textOf(node), at: this.clock.now() });
        await this.waitOrAbort(call, delays.sayMs * timeScale);
        return 'continue';
      case 'Play':
        call.heard.push({ kind: 'play', text: textOf(node), at: this.clock.now() });
        await this.waitOrAbort(call, node.attrs.loop === '0' ? Infinity : delays.playMs * timeScale);
        return 'continue';
      case 'Pause': {
        const seconds = Number(node.attrs.length || 1);
        await this.waitOrAbort(call, seconds >= 3600 ? Infinity : this.ms(seconds));
        return 'continue';
      }
      case 'Hangup':
        await this.endCall(call, 'completed', 'Hangup');
        return 'stop';
      case 'Reject':
        await this.endCall(call, node.attrs.reason === 'busy' ? 'busy' : 'no-answer', 'Reject');
        return 'stop';
      case 'Redirect': {
        const parsed = await this.fetchTwiml(call, textOf(node), node.attrs.method || 'POST', {}, 'redirect');
        if (!parsed || !alive()) return 'stop';
        await this.runTwiml(call, parsed);
        return 'stop';
      }
      case 'Dial':
        await this.runDial(call, node, alive);
        return alive() ? 'continue' : 'stop';
      case 'Gather':
        return this.runGather(call, node, alive);
      case 'Record':
        return this.runRecord(call, node, alive);
      case 'Start': {
        const transcription = node.children.find((child) => child.name === 'Transcription');
        if (transcription) this.startTranscription(call, transcription.attrs);
        return 'continue';
      }
      case 'Stop': {
        if (node.children.some((child) => child.name === 'Transcription')) this.stopTranscription(call);
        return 'continue';
      }
      default:
        return 'continue';
    }
  }

  private async runDial(call: Call, node: TwimlNode, alive: () => boolean): Promise<void> {
    const conference = node.children.find((child) => child.name === 'Conference');
    const nouns = node.children.filter((child) => child.name === 'Number' || child.name === 'Client');
    const plain = node.text.trim();
    const targets: TwimlNode[] = nouns.length > 0 ? nouns : plain && !conference ? [{ name: 'Number', attrs: {}, text: plain, children: [] }] : [];
    if (!conference && targets.length === 0) {
      this.timeline.record('warn', `${this.tag(call)} <Dial> needs <Conference>, <Number>, <Client> or a phone number; call ends`);
      await this.endCall(call, 'completed', 'unsupported Dial');
      return;
    }
    let dialParams: Record<string, unknown>;
    if (conference) {
      await this.joinConference(call, conference);
      dialParams = { DialCallStatus: 'answered' };
    } else {
      const outcome = await this.dialLegs(call, node, targets);
      dialParams = { DialCallStatus: outcome.status, ...(outcome.leg ? { DialCallSid: outcome.leg.sid } : {}), ...(outcome.leg && outcome.answered ? { DialCallDuration: String(this.durationSeconds(outcome.leg)) } : {}) };
    }
    if (!alive()) return;
    if (node.attrs.action) {
      const parsed = await this.fetchTwiml(call, node.attrs.action, node.attrs.method || 'POST', dialParams, 'dial-action');
      if (parsed && alive()) await this.runTwiml(call, parsed);
    }
  }

  private async dialLegs(call: Call, node: TwimlNode, targets: TwimlNode[]): Promise<{ status: string; leg: Call | null; answered: boolean }> {
    const legs: Call[] = [];
    for (const target of targets) {
      const identityNode = target.children.find((child) => child.name === 'Identity');
      const identity = target.name === 'Client' ? textOf(target) || (identityNode ? textOf(identityNode) : '') : '';
      const destination = target.name === 'Client' ? (identity ? `client:${identity}` : '') : textOf(target);
      if (!destination) {
        this.timeline.record('warn', `${this.tag(call)} <${target.name}> has no ${target.name === 'Client' ? 'identity (write it as the text or in <Identity>)' : 'phone number'}; it is not dialled`, { callSid: call.sid });
        continue;
      }
      const parsed = this.parseTarget(destination);
      const customParams = { ...parsed.customParams };
      for (const parameter of target.children) if (parameter.name === 'Parameter' && parameter.attrs.name) customParams[parameter.attrs.name] = parameter.attrs.value ?? '';
      const leg = this.makeCall({
        kind: parsed.kind,
        to: parsed.to,
        customParams,
        from: node.attrs.callerId || call.from,
        direction: 'outbound-dial',
        timeoutSec: Number(node.attrs.timeout || 30),
      });
      this.timeline.record('call', `${this.tag(call)} dials ${this.tag(leg)}`, { callSid: leg.sid });
      legs.push(leg);
    }
    if (legs.length === 0) return { status: 'failed', leg: null, answered: false };
    const record = recordingFromAttr(node.attrs.record);
    let dialRecording: Recording | null = null;
    const startDialRecording = () => {
      if (!dialRecording) dialRecording = this.recordings.start({ call, source: 'DialVerb', dual: record.dual, track: (node.attrs.recordingTrack as 'inbound' | 'outbound' | 'both') || 'both', callback: recordingCallbackFrom(node.attrs) });
    };
    let winner = null as Call | null;
    await new Promise<void>((resolve) => {
      const off = this.onCall((type, changed) => {
        if (type === 'ringing' && legs.includes(changed)) {
          this.emitCall('ringing', call);
          if (record.start === 'ringing') startDialRecording();
        }
        if (type === 'answered' && legs.includes(changed) && !winner) {
          winner = changed;
          this.markAnswered(call);
          if (record.start === 'answer') startDialRecording();
          for (const other of legs) if (other !== changed && !other.ended) this.endCall(other, 'canceled', 'another party answered').catch(() => undefined);
        }
        if (type === 'ended' && changed === call) {
          for (const leg of legs) if (!leg.ended) this.endCall(leg, leg.status === 'in-progress' ? 'completed' : 'canceled', 'caller hung up').catch(() => undefined);
          off();
          resolve();
        }
        if (type === 'ended' && legs.includes(changed) && (changed === winner || (!winner && legs.every((leg) => leg.ended)))) {
          off();
          resolve();
        }
      });
      for (const leg of legs) this.runRestLeg(leg).catch((err: Error) => this.timeline.record('error', `dial leg ${leg.sid}: ${err.message}`));
    });
    if (dialRecording) this.recordings.stop(dialRecording, 'dial ended');
    const answered = winner as Call | null;
    if (answered) return { status: answered.status, leg: answered, answered: true };
    const unanswered = (['busy', 'no-answer', 'failed', 'canceled'] as const).find((status) => legs.some((leg) => leg.status === status));
    return { status: unanswered ?? legs[0].status, leg: legs[0], answered: false };
  }

  private async runGather(call: Call, node: TwimlNode, alive: () => boolean): Promise<'continue' | 'stop'> {
    const timeoutMs = this.ms(Number(node.attrs.timeout || 5));
    const numDigits = node.attrs.numDigits ? Number(node.attrs.numDigits) : null;
    const finishOnKey = node.attrs.finishOnKey ?? '#';
    const digits = await new Promise<string | null>((resolve) => {
      let timer: unknown = null;
      const wake = () => finish(null);
      const finish = (value: string | null) => {
        if (timer) this.clock.clearTimeout(timer);
        call.waiters.delete(wake);
        if (call.gather === pending) call.gather = null;
        resolve(value);
      };
      const pending: GatherState = { buffer: '', numDigits, finishOnKey, prompting: node.children.length > 0, resolve: finish };
      call.gather = pending;
      const listen = () => {
        if (call.gather !== pending || !alive()) return;
        call.waiters.add(wake);
        timer = this.clock.setTimeout(() => finish(null), timeoutMs);
      };
      (async () => {
        for (const child of node.children) {
          if (!alive() || call.gather !== pending || !pending.prompting) break;
          await this.runVerb(call, child, alive, 'Gather');
        }
        pending.prompting = false;
        listen();
      })().catch((err: Error) => {
        this.timeline.record('error', `gather ${call.sid}: ${err.message}`);
        finish(null);
      });
    });
    if (!alive()) return 'stop';
    if (digits === null) {
      this.timeline.record('call', `${this.tag(call)} Gather timed out with no input`);
      return 'continue';
    }
    const target = node.attrs.action || call.url;
    if (!target) return this.endWithoutDocument(call, 'Gather');
    const parsed = await this.fetchTwiml(call, target, node.attrs.method || 'POST', { Digits: digits }, 'gather-action');
    if (parsed && alive()) await this.runTwiml(call, parsed);
    return 'stop';
  }

  pressDigits(call: Call, digits: string): boolean {
    const pending = call.gather;
    if (!pending) return false;
    if (pending.prompting) {
      pending.prompting = false;
      for (const wake of [...call.waiters]) wake();
    }
    for (const key of digits) {
      if (key === pending.finishOnKey) {
        pending.resolve(pending.buffer);
        return true;
      }
      pending.buffer += key;
      if (pending.numDigits && pending.buffer.length >= pending.numDigits) {
        pending.resolve(pending.buffer);
        return true;
      }
    }
    return true;
  }

  private transcriptionParams(call: Call, event: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
    const t = call.transcription as NonNullable<Call['transcription']>;
    t.seq += 1;
    const params: Record<string, unknown> = {
      AccountSid: this.options.accountSid,
      CallSid: call.sid,
      TranscriptionSid: t.sid,
      TranscriptionEvent: event,
      Timestamp: new Date().toISOString(),
      SequenceId: String(t.seq),
      LanguageCode: t.language,
      ...extra,
    };
    if (t.name) params.TranscriptionName = t.name;
    return params;
  }

  private postTranscription(call: Call, event: string, extra: Record<string, unknown> = {}, label = 'transcription'): Promise<void> {
    const t = call.transcription;
    if (!t?.url) return Promise.resolve();
    const params = this.transcriptionParams(call, event, extra);
    return this.serial(`transcription:${t.sid}`, () => this.webhooks.post(t.url, params, { label }));
  }

  private startTranscription(call: Call, attrs: Record<string, string>): void {
    const live = this.options.transcription.live;
    call.transcription = {
      url: attrs.statusCallbackUrl,
      name: attrs.name,
      language: attrs.languageCode || this.options.transcription.language,
      track: attrs.track || 'both_tracks',
      partial: attrs.partialResults === 'true',
      sid: 'GT' + hex(32),
      seq: 0,
      live,
      active: true,
      timer: null,
      lineIndex: 0,
    };
    if (!live || !this.options.transcription.events || !attrs.statusCallbackUrl) return;
    this.postTranscription(call, 'transcription-started', {}, 'transcription:started').catch(() => undefined);
    this.scheduleTranscriptionLine(call);
  }

  private scheduleTranscriptionLine(call: Call): void {
    const t = call.transcription;
    if (!t?.active || !t.live) return;
    const timer = this.clock.setTimeout(() => {
      call.timers.delete(timer);
      if (call.ended || !t.active) return;
      if (call.status === 'in-progress') {
        const lines = this.options.transcription.lines;
        const line = lines[t.lineIndex % lines.length] as string;
        const track = t.track === 'both_tracks' ? (t.lineIndex % 2 === 0 ? 'inbound_track' : 'outbound_track') : t.track;
        t.lineIndex += 1;
        const speak = this.options.transcription.callerSpeaks;
        const send = (text: string, final: boolean) => this.postTranscription(call, 'transcription-content', { Track: track, Final: String(final), TranscriptionData: JSON.stringify({ transcript: text, confidence: this.options.transcription.confidence }), PartialResults: String(t.partial) }, 'transcription:content').catch(() => undefined);
        if (speak) {
          const words = line.split(' ');
          const interim = t.partial ? Math.min(this.options.transcription.interimResults, Math.max(0, words.length - 1)) : 0;
          for (let step = 1; step <= interim; step += 1) send(words.slice(0, Math.max(1, Math.round((words.length * step) / (interim + 1)))).join(' '), false);
          send(line, true);
        }
      }
      this.scheduleTranscriptionLine(call);
    }, this.ms(this.options.transcription.contentIntervalSeconds));
    t.timer = timer;
    call.timers.add(timer);
  }

  private stopTranscription(call: Call): void {
    const t = call.transcription;
    if (!t?.active) return;
    t.active = false;
    if (t.timer) this.clock.clearTimeout(t.timer);
    if (t.live && this.options.transcription.events && t.url) this.postTranscription(call, 'transcription-stopped', {}, 'transcription:stopped').catch(() => undefined);
  }

  private async runRecord(call: Call, node: TwimlNode, alive: () => boolean): Promise<'continue' | 'stop'> {
    const seconds = Math.min(Number(node.attrs.maxLength || 3600), this.options.delays.recordSeconds);
    const startedAt = this.clock.now();
    const t = call.transcription;
    if (t?.url && this.options.transcription.events && !t.live) {
      const base = { CallSid: call.sid, TranscriptionSid: 'GT' + hex(32), Track: 'inbound_track' };
      await this.webhooks.post(t.url, { ...base, TranscriptionEvent: 'transcription-started', Timestamp: new Date().toISOString() }, { label: 'transcription' });
      if (this.options.transcription.callerSpeaks) {
        await this.webhooks.post(
          t.url,
          {
            ...base,
            TranscriptionEvent: 'transcription-content',
            TranscriptionData: JSON.stringify({ transcript: this.options.transcription.text, confidence: this.options.transcription.confidence }),
            Final: 'true',
            Timestamp: new Date().toISOString(),
          },
          { label: 'transcription' }
        );
      }
    }
    const rec = this.recordings.start({ call, source: 'RecordVerb', callback: recordingCallbackFrom(node.attrs) });
    call.heard.push({ kind: 'record', text: 'recording started', at: this.clock.now() });
    await this.waitOrAbort(call, this.ms(seconds));
    const elapsed = Math.max(1, Math.round((this.clock.now() - startedAt) / 1000));
    await this.recordings.finishNow(rec, elapsed);
    const recordingParams = {
      RecordingSid: rec.sid,
      RecordingUrl: this.recordings.url(rec),
      RecordingStatus: rec.status,
      RecordingDuration: String(rec.durationSeconds ?? elapsed),
    };
    if (!alive()) return 'stop';
    const target = node.attrs.action || call.url;
    if (!target) return this.endWithoutDocument(call, 'Record');
    const parsed = await this.fetchTwiml(call, target, node.attrs.method || 'POST', { ...recordingParams, Digits: 'hangup' }, 'record-action');
    if (parsed && alive()) await this.runTwiml(call, parsed);
    return 'stop';
  }

  private async endWithoutDocument(call: Call, verb: string): Promise<'stop'> {
    this.timeline.record('warn', `${this.tag(call)} <${verb}> has no action and the call has no document URL (inline Twiml); the call ends`);
    await this.endCall(call, 'completed', `${verb} without action or document URL`);
    return 'stop';
  }

  private callbackSpec(attrs: Record<string, string>): { url: string; events: string[] } | null {
    return attrs.statusCallback ? { url: attrs.statusCallback, events: (attrs.statusCallbackEvent || '').split(/\s+/).filter(Boolean) } : null;
  }

  private ensureConference(name: string, attrs: Record<string, string>): Conference {
    let conf = this.conferencesByName.get(name);
    if (conf && conf.status !== 'completed') return conf;
    conf = { sid: 'CF' + hex(32), name, status: 'init', started: false, participants: new Map(), seq: 1, cb: this.callbackSpec(attrs), created: this.clock.now() };
    this.conferences.set(conf.sid, conf);
    this.conferencesByName.set(name, conf);
    return conf;
  }

  private async conferenceEvent(conf: Conference, participant: Participant | null, event: string, callSid?: string, extra: Record<string, unknown> = {}): Promise<void> {
    const short = ({ 'conference-start': 'start', 'conference-end': 'end', 'participant-join': 'join', 'participant-leave': 'leave', 'participant-mute': 'mute', 'participant-unmute': 'mute', 'participant-hold': 'hold', 'participant-unhold': 'hold' } as Record<string, string>)[event];
    const cb = conf.cb;
    if (!cb || !cb.url || !cb.events.includes(short)) return;
    const params: Record<string, unknown> = {
      AccountSid: this.options.accountSid,
      ConferenceSid: conf.sid,
      FriendlyName: conf.name,
      StatusCallbackEvent: event,
      SequenceNumber: String(conf.seq),
      Timestamp: new Date().toUTCString(),
    };
    conf.seq += 1;
    if (callSid) params.CallSid = callSid;
    if (participant && event.startsWith('participant-')) {
      params.Muted = String(participant.muted);
      params.Hold = String(participant.hold);
      params.Coaching = 'false';
      params.EndConferenceOnExit = String(participant.endOnExit);
      params.StartConferenceOnEnter = String(participant.startOnEnter);
    }
    Object.assign(params, extra);
    await this.serial(`conf:${conf.sid}`, () => this.webhooks.post(cb.url, params, { label: `conference:${event}` }));
  }

  private async joinConference(call: Call, node: TwimlNode): Promise<void> {
    const name = textOf(node);
    const conf = this.ensureConference(name, node.attrs);
    let release: () => void = () => undefined;
    const done = new Promise<void>((resolve) => {
      release = resolve;
    });
    const participant: Participant = {
      call,
      conf,
      endOnExit: node.attrs.endConferenceOnExit === 'true',
      startOnEnter: node.attrs.startConferenceOnEnter !== 'false',
      waitUrl: node.attrs.waitUrl || null,
      hold: false,
      muted: node.attrs.muted === 'true',
      holdUrl: null,
      waiting: false,
      joinedAt: this.clock.now(),
      left: false,
      done,
      release,
    };
    call.participant = participant;
    conf.participants.set(call.sid, participant);
    this.timeline.record('conf', `${this.tag(call)} joins ${name} (startOnEnter=${participant.startOnEnter}, endOnExit=${participant.endOnExit})`, { callSid: call.sid, conference: name });
    if (!conf.started && participant.startOnEnter) {
      conf.started = true;
      conf.status = 'in-progress';
      this.timeline.record('conf', `${name} started`, { conference: name });
      await this.conferenceEvent(conf, participant, 'conference-start');
      const record = recordingFromAttr(node.attrs.record);
      if (record.start === 'start' && !this.recordedConferences.has(conf.sid)) {
        this.recordedConferences.add(conf.sid);
        this.recordings.start({ conferenceSid: conf.sid, source: 'Conference', dual: record.dual, track: (node.attrs.recordingTrack as 'inbound' | 'outbound' | 'both') || 'both', callback: recordingCallbackFrom(node.attrs) });
      }
      for (const other of conf.participants.values()) other.waiting = false;
    }
    await this.conferenceEvent(conf, participant, 'participant-join', call.sid);
    if (!conf.started) {
      participant.waiting = true;
      this.timeline.record('conf', `${this.tag(call)} waits in ${name} (conference not started)`);
      if (participant.waitUrl) this.webhooks.post(participant.waitUrl, this.standardParams(call), { label: 'wait-url' }).catch(() => undefined);
    }
    await participant.done;
  }

  private async leaveConference(participant: Participant, reason: string): Promise<void> {
    if (participant.left) return;
    participant.left = true;
    const { conf, call } = participant;
    conf.participants.delete(call.sid);
    if (call.participant === participant) call.participant = null;
    this.timeline.record('conf', `${this.tag(call)} leaves ${conf.name} (${reason})`, { callSid: call.sid, conference: conf.name });
    await this.conferenceEvent(conf, participant, 'participant-leave', call.sid, { ParticipantCallStatus: 'completed', ReasonParticipantLeft: reason === 'conference ended' ? 'moderator_ended_conference' : 'participant_hung_up' });
    participant.release();
    if (conf.status === 'completed') return;
    if (participant.endOnExit && conf.started) {
      await this.endConference(conf, 'endConferenceOnExit', call.sid);
    } else if (conf.participants.size === 0) {
      conf.status = 'completed';
      this.recordings.stopForConference(conf.sid, 'conference ended');
      if (conf.started || this.options.emitEndForUnstartedConference) {
        this.timeline.record('conf', `${conf.name} ended (empty)`, { conference: conf.name });
        await this.conferenceEvent(conf, null, 'conference-end', undefined, { ReasonConferenceEnded: 'last-participant-left', Reason: 'last-participant-left' });
      }
    }
  }

  private async endConference(conf: Conference, reason: string, endingCallSid?: string): Promise<void> {
    if (conf.status === 'completed') return;
    conf.status = 'completed';
    this.recordings.stopForConference(conf.sid, 'conference ended');
    this.timeline.record('conf', `${conf.name} ended (${reason})`, { conference: conf.name });
    for (const participant of [...conf.participants.values()]) await this.leaveConference(participant, 'conference ended');
    const why = endingCallSid ? 'participant-with-end-conference-on-exit-left' : 'conference-ended-via-api';
    await this.conferenceEvent(conf, null, 'conference-end', undefined, { ReasonConferenceEnded: why, Reason: endingCallSid ? `Participant ${endingCallSid} with endConferenceOnExit left the conference` : why, ...(endingCallSid ? { CallSidEndingConference: endingCallSid } : {}) });
  }

  private setHold(participant: Participant, hold: boolean, holdUrl: string | null, method: string | null): void {
    const changed = participant.hold !== hold;
    participant.hold = hold;
    participant.holdUrl = hold ? holdUrl || null : null;
    this.timeline.record('conf', `${this.tag(participant.call)} ${hold ? 'put on hold' : 'taken off hold'}`);
    if (hold && holdUrl) this.webhooks.post(holdUrl, this.standardParams(participant.call), { method: method || 'POST', label: 'hold-url' }).catch(() => undefined);
    if (changed) this.conferenceEvent(participant.conf, participant, hold ? 'participant-hold' : 'participant-unhold', participant.call.sid).catch(() => undefined);
  }

  private async redirectCall(call: Call, url: string, method = 'POST'): Promise<void> {
    this.timeline.record('call', `${this.tag(call)} redirected → ${url}`);
    this.abortExec(call);
    const parsed = await this.fetchTwiml(call, url, method, { CallStatus: 'in-progress' }, 'redirect');
    if (!parsed || call.ended) return;
    await this.runTwiml(call, parsed);
  }

  private async answerCall(call: Call): Promise<void> {
    call.status = 'in-progress';
    call.startTime = this.clock.now();
    this.timeline.record('call', `${this.tag(call)} answered`, { callSid: call.sid });
    await this.deliverCallStatus(call, 'answered', 'in-progress');
    if (call.ended) return;
    this.partyFor(call)?.onAnswered(call);
    this.emitCall('answered', call);
    const parsed = call.url ? await this.fetchTwiml(call, call.url, call.method, {}, 'join') : call.twiml ? parseTwiml(call.twiml) : null;
    if (!parsed || call.ended) return;
    await this.runTwiml(call, parsed);
  }

  private async runInlineTwiml(call: Call, twiml: string): Promise<void> {
    this.abortExec(call);
    const parsed = parseTwiml(twiml);
    if (call.ended) return;
    call.url = null;
    await this.runTwiml(call, parsed);
  }

  decideRing(call: Call, decision: RingDecision): boolean {
    if (!call.ringResolve) return false;
    const resolve = call.ringResolve;
    call.ringResolve = null;
    resolve(decision);
    return true;
  }

  private async runRestLeg(call: Call): Promise<void> {
    await new Promise((resolve) => this.clock.setTimeout(() => resolve(undefined), this.options.delays.restResponseGapMs));
    if (call.ended) return;
    await this.deliverCallStatus(call, 'initiated', 'initiated');
    if (call.ended) return;
    await new Promise((resolve) => this.clock.setTimeout(() => resolve(undefined), this.options.delays.ringingAfterMs));
    if (call.ended) return;
    call.status = 'ringing';
    this.timeline.record('call', `${this.tag(call)} ringing (timeout ${call.timeoutSec}s)`, { callSid: call.sid });
    this.emitCall('ringing', call);
    await this.deliverCallStatus(call, 'ringing', 'ringing');
    if (call.ended) return;
    const party = this.partyFor(call);
    const decision = await new Promise<RingDecision>((resolve) => {
      call.ringResolve = resolve;
      call.ringTimer = this.clock.setTimeout(() => this.decideRing(call, { action: 'timeout' }), this.ms(call.timeoutSec));
      if (!party) {
        this.timeline.record('warn', `${this.tag(call)} has no simulated phone registered; it will ring until timeout`);
        return;
      }
      party.onRing(call).then(resolve, () => undefined);
    });
    if (call.ringTimer) this.clock.clearTimeout(call.ringTimer);
    if (call.ended) return;
    if (decision.action === 'answer') await this.answerCall(call);
    else if (decision.action === 'decline') await this.endCall(call, this.options.declineStatus, 'declined by callee');
    else if (decision.action === 'timeout') await this.endCall(call, 'no-answer', 'ring timeout');
  }

  private parseTarget(to: string): { to: string; customParams: Record<string, string>; kind: CallKind } {
    if (to.startsWith('client:')) {
      const [identity, query = ''] = to.slice(7).split('?');
      const customParams: Record<string, string> = {};
      for (const [key, value] of new URLSearchParams(query)) customParams[key] = value;
      return { to: `client:${identity}`, customParams, kind: 'client-leg' };
    }
    return { to, customParams: {}, kind: 'pstn-leg' };
  }

  restCreateCall(form: URLSearchParams): Call {
    this.checkRest('Calls.create', form);
    const to = form.get('To');
    const from = form.get('From');
    const url = form.get('Url');
    const twiml = form.get('Twiml');
    if (!to || !from || (!url && !twiml)) throw new RestError(400, 21205, 'To, From and Url (or Twiml) are required');
    const target = this.parseTarget(to);
    const events = form.getAll('StatusCallbackEvent');
    const statusCallbackUrl = form.get('StatusCallback');
    const call = this.makeCall({
      kind: target.kind,
      to: target.to,
      customParams: target.customParams,
      from,
      url: url || null,
      twiml: url ? null : twiml,
      method: form.get('Method') || 'POST',
      timeoutSec: Number(form.get('Timeout') || 60),
      statusCallback: statusCallbackUrl ? { url: statusCallbackUrl, events: events.length > 0 ? events : ['completed'], method: form.get('StatusCallbackMethod') || 'POST' } : null,
    });
    this.timeline.record('rest', `Calls.create → ${this.tag(call)} from ${from}`, { callSid: call.sid });
    this.runRestLeg(call).catch((err: Error) => this.timeline.record('error', `leg ${call.sid}: ${err.stack || err.message}`));
    return call;
  }

  restCreateCallRecording(callSid: string, form: URLSearchParams): Recording {
    const call = this.getCallOr404(callSid);
    this.checkRest('Calls.Recordings.create', form);
    if (call.ended) throw new RestError(400, 21220, 'Call is not in progress; cannot start a recording');
    const url = form.get('RecordingStatusCallback');
    const events = (form.get('RecordingStatusCallbackEvent') || 'completed').split(/[\s,]+/).filter(Boolean);
    const track = form.get('RecordingTrack');
    return this.recordings.start({
      call,
      source: 'StartCallRecordingAPI',
      dual: form.get('RecordingChannels') === 'dual',
      track: track === 'inbound' || track === 'outbound' ? track : 'both',
      callback: url ? { url, events, method: form.get('RecordingStatusCallbackMethod') || 'POST' } : null,
    });
  }

  getRecordingOr404(sid: string): Recording {
    const rec = this.recordings.items.get(sid);
    if (!rec) throw new RestError(404, 20404, `The requested resource /Recordings/${sid}.json was not found`);
    return rec;
  }

  restUpdateRecording(sid: string, form: URLSearchParams): Recording {
    const rec = this.getRecordingOr404(sid);
    this.checkRest('Recordings.update', form);
    const status = form.get('Status');
    if (status === 'stopped') this.recordings.stop(rec, 'stopped via REST');
    else if (status === 'paused') this.recordings.pause(rec);
    else if (status === 'in-progress') this.recordings.resume(rec);
    return rec;
  }

  getCallOr404(sid: string): Call {
    const call = this.calls.get(sid);
    if (!call) throw new RestError(404, 20404, `The requested resource /Calls/${sid}.json was not found`);
    return call;
  }

  restUpdateCall(sid: string, form: URLSearchParams): Call {
    const call = this.getCallOr404(sid);
    this.checkRest('Calls.update', form);
    const status = form.get('Status');
    const url = form.get('Url');
    const twiml = form.get('Twiml');
    if (status === 'canceled') {
      if (call.status !== 'queued' && call.status !== 'ringing') throw new RestError(400, 21220, 'Cannot cancel a call that is not queued or ringing');
      this.timeline.record('rest', `Calls.update ${this.tag(call)} Status=canceled`);
      this.endCall(call, 'canceled', 'canceled via REST').catch(() => undefined);
    } else if (status === 'completed') {
      if (call.ended) throw new RestError(400, 21220, 'Call is not in progress');
      this.timeline.record('rest', `Calls.update ${this.tag(call)} Status=completed`);
      this.endCall(call, call.status === 'in-progress' ? 'completed' : 'canceled', 'completed via REST').catch(() => undefined);
    } else if (url) {
      if (call.status !== 'in-progress') throw new RestError(400, 21220, 'Call is not in progress; cannot redirect');
      this.timeline.record('rest', `Calls.update ${this.tag(call)} Url=${url}`);
      this.redirectCall(call, url, form.get('Method') || 'POST').catch((err: Error) => this.timeline.record('error', `redirect ${call.sid}: ${err.message}`));
    } else if (twiml) {
      if (call.status !== 'in-progress') throw new RestError(400, 21220, 'Call is not in progress; cannot replace its TwiML');
      this.timeline.record('rest', `Calls.update ${this.tag(call)} Twiml`);
      this.runInlineTwiml(call, twiml).catch((err: Error) => this.timeline.record('error', `inline twiml ${call.sid}: ${err.message}`));
    }
    return call;
  }

  getConferenceOr404(sid: string): Conference {
    const conf = this.conferences.get(sid);
    if (!conf) throw new RestError(404, 20404, `The requested resource /Conferences/${sid}.json was not found`);
    return conf;
  }

  private getParticipantOr404(confSid: string, callSid: string): Participant {
    const participant = this.getConferenceOr404(confSid).participants.get(callSid);
    if (!participant) throw new RestError(404, 20404, `The requested resource /Conferences/${confSid}/Participants/${callSid}.json was not found`);
    return participant;
  }

  restUpdateParticipant(confSid: string, callSid: string, form: URLSearchParams): Participant {
    const participant = this.getParticipantOr404(confSid, callSid);
    this.checkRest('Participants.update', form);
    if (form.has('EndConferenceOnExit')) {
      participant.endOnExit = form.get('EndConferenceOnExit') === 'true';
      this.timeline.record('rest', `Participants.update ${this.tag(participant.call)} EndConferenceOnExit=${participant.endOnExit}`);
    }
    if (form.has('Muted')) {
      const muted = form.get('Muted') === 'true';
      this.timeline.record('rest', `Participants.update ${this.tag(participant.call)} Muted=${muted}`);
      const changed = participant.muted !== muted;
      participant.muted = muted;
      if (changed) this.conferenceEvent(participant.conf, participant, muted ? 'participant-mute' : 'participant-unmute', participant.call.sid).catch(() => undefined);
    }
    if (form.has('Hold')) {
      this.timeline.record('rest', `Participants.update ${this.tag(participant.call)} Hold=${form.get('Hold')}`);
      this.setHold(participant, form.get('Hold') === 'true', form.get('HoldUrl'), form.get('HoldMethod'));
    }
    return participant;
  }

  restRemoveParticipant(confSid: string, callSid: string): void {
    const participant = this.getParticipantOr404(confSid, callSid);
    this.timeline.record('rest', `Participants.remove ${this.tag(participant.call)}`);
    this.leaveConference(participant, 'removed via REST').catch(() => undefined);
  }

  restUpdateConference(sid: string, form: URLSearchParams): Conference {
    const conf = this.getConferenceOr404(sid);
    this.checkRest('Conferences.update', form);
    if (form.get('Status') === 'completed') {
      this.timeline.record('rest', `Conferences.update ${conf.name} Status=completed`);
      this.endConference(conf, 'ended via REST').catch(() => undefined);
    }
    return conf;
  }

  restListConferences(query: URLSearchParams): Conference[] {
    const name = query.get('FriendlyName');
    const status = query.get('Status');
    const limit = Number(query.get('PageSize') || 50);
    return [...this.conferences.values()]
      .filter((conf) => (!name || conf.name === name) && (!status || conf.status === status))
      .sort((a, b) => b.created - a.created)
      .slice(0, limit);
  }

  numberRecord(e164: string): NumberRecord {
    let record = this.numbers.get(e164);
    if (!record) {
      record = { sid: 'PN' + hex(32), phoneNumber: e164, voiceUrl: null, voiceMethod: 'POST', smsUrl: null };
      this.numbers.set(e164, record);
    }
    return record;
  }

  numberBySid(sid: string): NumberRecord {
    for (const record of this.numbers.values()) if (record.sid === sid) return record;
    throw new RestError(404, 20404, `The requested resource /IncomingPhoneNumbers/${sid}.json was not found`);
  }

  async startInbound(from: string, to: string): Promise<Call> {
    const call = this.makeCall({ kind: 'pstn-inbound', direction: 'inbound', from, to, status: 'ringing', startTime: this.clock.now() });
    this.timeline.record('call', `${this.tag(call)} dials ${to}`, { callSid: call.sid });
    const record = this.numbers.get(to);
    if (!record?.voiceUrl) {
      this.timeline.record('warn', `no voice URL configured for ${to}; call fails`);
      await this.endCall(call, 'failed', 'no voice URL for number');
      return call;
    }
    call.url = record.voiceUrl;
    call.method = record.voiceMethod;
    (async () => {
      const parsed = await this.fetchTwiml(call, record.voiceUrl as string, record.voiceMethod, {}, 'inbound');
      if (!parsed || call.ended) return;
      if (!parsed.children.some((node) => node.name === 'Reject')) {
        call.status = 'in-progress';
        call.startTime = this.clock.now();
      }
      await this.runTwiml(call, parsed);
    })().catch((err: Error) => this.timeline.record('error', `inbound ${call.sid}: ${err.stack || err.message}`));
    return call;
  }

  async startClientOutbound(identity: string, params: Record<string, string>): Promise<Call> {
    const call = this.makeCall({ kind: 'client-outbound', direction: 'inbound', from: `client:${identity}`, to: params.To ?? '', status: 'ringing', customParams: { ...params } });
    this.timeline.record('call', `${this.tag(call)} connects to ${params.To ?? '(no To)'}`, { callSid: call.sid });
    const url = this.options.voice.outboundVoiceUrl;
    if (!url) {
      this.timeline.record('warn', 'no TwiML App voice URL configured (voice.outboundVoiceUrl); outbound call fails');
      await this.endCall(call, 'failed', 'no TwiML App voice URL');
      return call;
    }
    call.url = url;
    (async () => {
      const { To: _to, From: _from, ...rest } = params;
      const parsed = await this.fetchTwiml(call, url, 'POST', rest, 'outbound');
      if (!parsed || call.ended) return;
      const dialsOut = parsed.children.some((node) => node.name === 'Dial' && node.children.some((child) => child.name === 'Number' || child.name === 'Client'));
      if (!dialsOut && !parsed.children.some((node) => node.name === 'Reject')) this.markAnswered(call);
      await this.runTwiml(call, parsed);
    })().catch((err: Error) => this.timeline.record('error', `outbound ${call.sid}: ${err.stack || err.message}`));
    return call;
  }

  hangup(call: Call, reason = 'hangs up'): Promise<void> {
    return this.endCall(call, 'completed', reason);
  }

  private shutdownAll(): void {
    for (const call of this.calls.values()) {
      if (call.ended) continue;
      call.ended = true;
      call.endTime = this.clock.now();
      for (const timer of call.timers) this.clock.clearTimeout(timer);
      if (call.ringTimer) this.clock.clearTimeout(call.ringTimer);
      call.execToken += 1;
      for (const wake of [...call.waiters]) wake();
      if (call.gather) {
        const pending = call.gather;
        call.gather = null;
        pending.resolve(null);
      }
    }
  }

  reset(): void {
    this.shutdownAll();
    this.calls.clear();
    this.conferences.clear();
    this.conferencesByName.clear();
    this.chains.clear();
    this.recordings.reset();
    this.recordedConferences.clear();
    this.reported.clear();
    for (const phone of this.phones.values()) phone.reset?.();
  }

  callJson(call: Call) {
    const account = this.options.accountSid;
    return {
      sid: call.sid,
      account_sid: account,
      status: call.status,
      direction: call.direction,
      from: call.from,
      to: call.to,
      from_formatted: call.from,
      to_formatted: call.to,
      api_version: '2010-04-01',
      parent_call_sid: null,
      price: null,
      answered_by: null,
      date_created: rfc2822(call.created),
      date_updated: rfc2822(call.endTime ?? this.clock.now()),
      start_time: rfc2822(call.startTime),
      end_time: rfc2822(call.endTime),
      duration: call.endTime && call.startTime ? String(this.durationSeconds(call)) : call.endTime ? '0' : null,
      uri: `/2010-04-01/Accounts/${account}/Calls/${call.sid}.json`,
    };
  }

  conferenceJson(conf: Conference) {
    const account = this.options.accountSid;
    return {
      sid: conf.sid,
      account_sid: account,
      friendly_name: conf.name,
      status: conf.status,
      api_version: '2010-04-01',
      date_created: rfc2822(conf.created),
      date_updated: rfc2822(this.clock.now()),
      region: 'us1',
      uri: `/2010-04-01/Accounts/${account}/Conferences/${conf.sid}.json`,
    };
  }

  numberJson(record: NumberRecord) {
    const account = this.options.accountSid;
    return {
      sid: record.sid,
      account_sid: account,
      phone_number: record.phoneNumber,
      friendly_name: record.phoneNumber,
      voice_url: record.voiceUrl,
      voice_method: record.voiceMethod,
      sms_url: record.smsUrl,
      capabilities: { voice: true, sms: true, mms: false, fax: false },
      uri: `/2010-04-01/Accounts/${account}/IncomingPhoneNumbers/${record.sid}.json`,
    };
  }

  snapshot() {
    return {
      calls: [...this.calls.values()].map((call) => ({
        sid: call.sid,
        who: this.label(call),
        status: call.status,
        seconds: this.durationSeconds(call),
        conference: call.participant?.conf.name ?? null,
        hold: call.participant?.hold ?? false,
        waiting: call.participant?.waiting ?? false,
      })),
      conferences: [...this.conferences.values()].map((conf) => ({
        sid: conf.sid,
        name: conf.name,
        status: conf.status,
        participants: [...conf.participants.values()].map((p) => this.label(p.call)),
      })),
    };
  }
}
