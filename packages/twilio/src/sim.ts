import type http from 'node:http';
import { Timeline, VirtualClock, realClock, waitFor, type WaitForOptions } from '@callsim/core';
import { Engine } from './engine.js';
import { CallerPhone, ExternalPhone, SimPhone } from './phones.js';
import { resolveOptions, type PhoneSettings, type TwilioSimOptions } from './options.js';
import { addressOf, startRestServer, type ControlHandler } from './server.js';
import { Webhooks } from './webhooks.js';
import { DeviceHub } from './devices.js';
import { startProxy, type CallsimProxy } from './proxy.js';
import type { FaultInput, FaultRule } from './faults.js';
import { callInfo, conferenceInfo, type CallInfo, type ConferenceInfo } from './api.js';
import { FIELDS, applyValues, flattenNested, readValues, toNested } from './config.js';

export interface NumberConfig {
  voiceUrl?: string | null;
  voiceMethod?: string;
  smsUrl?: string | null;
}

export class TwilioSim {
  readonly callers = new Map<string, CallerPhone>();
  readonly devices: DeviceHub;
  proxy: CallsimProxy | null = null;

  constructor(
    readonly engine: Engine,
    readonly timeline: Timeline,
    readonly webhooks: Webhooks,
    private readonly server: http.Server,
    readonly accountSid: string,
    readonly authToken: string
  ) {
    this.devices = new DeviceHub(engine, timeline, (identity) => this.phone(identity), engine.options.voice);
  }

  get url(): string {
    const { port, address } = addressOf(this.server);
    return `http://${address === '::' ? '127.0.0.1' : address}:${port}`;
  }

  phone(identity: string, settings: PhoneSettings = {}): SimPhone {
    const existing = this.engine.phones.get(identity) as SimPhone | undefined;
    if (existing) {
      existing.settings = { ...existing.settings, ...settings };
      return existing;
    }
    const phone = new SimPhone(this.engine, this.engine.options, identity, settings);
    this.engine.phones.set(identity, phone);
    return phone;
  }

  calls(): CallInfo[] {
    return [...this.engine.calls.values()].map(callInfo);
  }

  call(sid: string): CallInfo | null {
    const call = this.engine.calls.get(sid);
    return call ? callInfo(call) : null;
  }

  conferences(): ConferenceInfo[] {
    return [...this.engine.conferences.values()].map(conferenceInfo);
  }

  conference(name: string): ConferenceInfo | null {
    const conference = this.engine.conferencesByName.get(name);
    return conference ? conferenceInfo(conference) : null;
  }

  configureNumber(e164: string, config: NumberConfig): void {
    const record = this.engine.numberRecord(e164);
    if (config.voiceUrl !== undefined) record.voiceUrl = config.voiceUrl;
    if (config.voiceMethod) record.voiceMethod = config.voiceMethod;
    if (config.smsUrl !== undefined) record.smsUrl = config.smsUrl;
  }

  async dial({ from, to, patienceSeconds }: { from: string; to: string; patienceSeconds?: number }): Promise<CallerPhone> {
    const call = await this.engine.startInbound(from, to);
    const caller = new CallerPhone(this.engine, call, { patienceSeconds });
    this.callers.set(call.sid, caller);
    return caller;
  }

  readonly handleControl: ControlHandler = async (method, path, query, body) => {
    const input = (body ?? {}) as Record<string, any>;
    const parts = path.split('/').filter(Boolean);
    const [head, id, action] = parts;
    if (head === 'timeline' && method === 'GET') {
      const since = Number(query.get('since') ?? 0);
      return { status: 200, payload: { entries: this.timeline.entries.slice(since), next: this.timeline.entries.length } };
    }
    if (head === 'snapshot' && method === 'GET') return { status: 200, payload: this.snapshot() };
    if (head === 'reset' && method === 'POST') {
      this.reset();
      return { status: 204 };
    }
    if (head === 'clock' && method === 'GET') {
      const clock = this.engine.clock;
      return { status: 200, payload: { virtual: clock instanceof VirtualClock, now: clock.now(), iso: new Date(clock.now()).toISOString(), pendingTimers: clock instanceof VirtualClock ? clock.pendingCount : null } };
    }
    if (head === 'clock' && method === 'POST') {
      const clock = this.engine.clock;
      if (!(clock instanceof VirtualClock)) return { status: 409, payload: { error: 'simulator is running on the real clock; create it with a VirtualClock' } };
      if (input.set !== undefined) clock.set(new Date(input.set));
      if (input.advanceMs !== undefined) await clock.advance(Number(input.advanceMs));
      if (input.advanceSeconds !== undefined) await clock.advance(Number(input.advanceSeconds) * 1000);
      this.timeline.record('config', `clock now ${new Date(clock.now()).toISOString()}`);
      return { status: 200, payload: { now: clock.now(), iso: new Date(clock.now()).toISOString(), pendingTimers: clock.pendingCount } };
    }
    if (head === 'config' && !id && method === 'GET') {
      return { status: 200, payload: { values: readValues(this.engine.options), fields: FIELDS, readonly: { url: this.url, port: this.engine.options.port, host: this.engine.options.host } } };
    }
    if (head === 'config' && !id && method === 'POST') {
      const result = applyValues(this.engine.options, input.values ?? {});
      if (Object.keys(result.errors).length > 0) return { status: 400, payload: { errors: result.errors } };
      for (const path of result.applied) this.timeline.record('config', `${path} = ${JSON.stringify(readValues(this.engine.options)[path])}`);
      return { status: 200, payload: { values: readValues(this.engine.options) } };
    }
    if (head === 'config' && id === 'export' && method === 'GET') return { status: 200, payload: this.exportConfig() };
    if (head === 'config' && id === 'import' && method === 'POST') {
      const errors = this.importConfig(input);
      if (errors) return { status: 400, payload: { errors } };
      this.timeline.record('config', 'configuration imported');
      return { status: 200, payload: this.exportConfig() };
    }
    if (head === 'devices') return this.handleDevices(method, parts, input);
    if (head === 'voice' && id === 'twiml-app' && method === 'POST') {
      this.engine.options.voice.outboundVoiceUrl = input.voiceUrl ? String(input.voiceUrl) : null;
      this.timeline.record('config', `TwiML App voice URL = ${this.engine.options.voice.outboundVoiceUrl}`);
      return { status: 204 };
    }
    if (head === 'voice' && id === 'tokens' && method === 'POST') {
      const identity = String(input.identity ?? '*');
      if (input.reject === false) this.devices.rejectTokensFor.delete(identity);
      else this.devices.rejectTokensFor.add(identity);
      this.timeline.record('device', `token rejection for ${identity === '*' ? 'every identity' : identity}: ${input.reject === false ? 'off' : 'on'}`);
      return { status: 204 };
    }
    if (head === 'numbers' && id && method === 'DELETE') {
      this.engine.numbers.delete(decodeURIComponent(id));
      return { status: 204 };
    }
    if (head === 'phones' && id && !action && method === 'DELETE') {
      this.removePhone(id);
      return { status: 204 };
    }
    if (head === 'numbers' && method === 'POST') {
      this.configureNumber(String(input.number), { voiceUrl: input.voiceUrl, voiceMethod: input.voiceMethod, smsUrl: input.smsUrl });
      return { status: 204 };
    }
    if (head === 'phones' && id && !action && method === 'POST') {
      this.phone(id, input);
      return { status: 204 };
    }
    if (head === 'phones' && id && action && method === 'POST') {
      const phone = this.phone(id);
      const ok = action === 'answer' ? phone.answer(input.callSid) : action === 'decline' ? phone.decline(input.callSid) : action === 'hangup' ? phone.hangup() : null;
      if (ok === null) return null;
      return { status: 200, payload: { ok } };
    }
    if (head === 'dial' && method === 'POST') {
      const caller = await this.dial({ from: input.from, to: input.to, patienceSeconds: input.patienceSeconds });
      return { status: 201, payload: { callSid: caller.sid, status: caller.status } };
    }
    if (head === 'callers' && id && action && method === 'POST') {
      const caller = this.callers.get(id);
      if (!caller) return { status: 404, payload: { error: 'unknown caller' } };
      if (action === 'hangup') await caller.hangup();
      else if (action === 'press') caller.press(String(input.digits ?? ''));
      else return null;
      return { status: 204 };
    }
    if (head === 'callers' && id && method === 'GET') {
      const caller = this.callers.get(id);
      if (!caller) return { status: 404, payload: { error: 'unknown caller' } };
      return { status: 200, payload: { callSid: caller.sid, status: caller.status, ended: caller.ended, heard: caller.heard } };
    }
    if (head === 'faults' && method === 'POST') {
      const rule = this.injectFault({
        match: input.match ? { label: input.match.label, urlIncludes: input.match.urlIncludes } : undefined,
        action: input.action,
        times: input.times,
        probability: input.probability,
      });
      return { status: 201, payload: { hits: rule.hits } };
    }
    if (head === 'faults' && method === 'DELETE') {
      if (id !== undefined) this.webhooks.faults.splice(Number(id), 1);
      else this.clearFaults();
      return { status: 204 };
    }
    return null;
  };

  private async handleDevices(method: string, parts: string[], input: Record<string, any>): Promise<{ status: number; payload?: unknown } | null> {
    const fail = (error: { status: number; code: number; message: string }) => ({ status: error.status, payload: { code: error.code, message: error.message } });
    const hub = this.devices;
    const [, id, action, callSid, verb] = parts;
    if (!id && method === 'GET') return { status: 200, payload: { devices: hub.snapshot() } };
    if (!id && method === 'POST') {
      const result = hub.register(String(input.token ?? ''), input.identity);
      return 'status' in result ? fail(result) : { status: 201, payload: result };
    }
    if (!id) return null;
    const identity = decodeURIComponent(id);
    if (!action && method === 'DELETE') {
      hub.unregister(identity);
      return { status: 204 };
    }
    if (method !== 'POST') return null;
    if (action === 'token') {
      const result = hub.updateToken(identity, String(input.token ?? ''));
      return 'status' in result ? fail(result) : { status: 200, payload: result };
    }
    if (action === 'fire') {
      const ok = input.event === 'tokenWillExpire' ? hub.fireTokenWillExpire(identity) : input.event === 'error' ? hub.fireError(identity, Number(input.code ?? 31000), String(input.message ?? 'error fired by callsim')) : null;
      if (ok === null) return { status: 400, payload: { error: 'event must be tokenWillExpire or error' } };
      return ok ? { status: 204 } : { status: 404, payload: { error: `no registered device for ${identity}` } };
    }
    if (action === 'expire-token') return hub.expireToken(identity) ? { status: 204 } : { status: 404, payload: { error: `no registered device for ${identity}` } };
    if (action === 'connect') {
      const params: Record<string, string> = {};
      for (const [key, value] of Object.entries((input.params ?? {}) as Record<string, unknown>)) params[key] = String(value);
      const result = await hub.connect(identity, params);
      return 'status' in result ? fail(result) : { status: 201, payload: result };
    }
    if (action === 'ring') {
      if (!hub.devices.has(identity)) return { status: 404, payload: { error: `no registered device for ${identity}` } };
      const form = new URLSearchParams({ To: `client:${identity}`, From: String(input.from ?? '+15550001111'), Url: `${this.url}/_callsim/twiml/demo`, Timeout: String(input.timeoutSeconds ?? 30) });
      const call = this.engine.restCreateCall(form);
      return { status: 201, payload: { callSid: call.sid } };
    }
    if (action === 'calls' && callSid && verb) {
      if (verb === 'accept' || verb === 'reject' || verb === 'disconnect') {
        const ok = verb === 'accept' ? hub.accept(identity, callSid) : verb === 'reject' ? hub.reject(identity, callSid) : hub.disconnect(identity, callSid);
        return { status: 200, payload: { ok } };
      }
      if (verb === 'mute') {
        hub.note(identity, `${input.muted ? 'muted' : 'unmuted'} the call`, callSid);
        return { status: 204 };
      }
      if (verb === 'digits') {
        hub.note(identity, `sent digits ${String(input.digits ?? '')}`, callSid);
        return { status: 204 };
      }
    }
    return null;
  }

  removePhone(identity: string): void {
    const phone = this.engine.phones.get(identity);
    phone?.reset?.();
    this.engine.phones.delete(identity);
  }

  exportConfig(): Record<string, unknown> {
    const numbers: Record<string, NumberConfig> = {};
    for (const record of this.engine.numbers.values()) numbers[record.phoneNumber] = { voiceUrl: record.voiceUrl, voiceMethod: record.voiceMethod, smsUrl: record.smsUrl };
    const phones: Record<string, unknown> = {};
    for (const [identity, party] of this.engine.phones) phones[identity] = (party as SimPhone).settings;
    return { ...toNested(readValues(this.engine.options)), numbers, phones };
  }

  importConfig(input: Record<string, any>): Record<string, string> | null {
    const result = applyValues(this.engine.options, flattenNested(input));
    if (Object.keys(result.errors).length > 0) return result.errors;
    for (const [number, config] of Object.entries((input.numbers ?? {}) as Record<string, NumberConfig>)) this.configureNumber(number, config);
    for (const [identity, settings] of Object.entries((input.phones ?? {}) as Record<string, PhoneSettings>)) this.phone(identity, settings);
    return null;
  }

  snapshot() {
    const engine = this.engine;
    const phones = [...engine.phones.entries()].map(([identity, party]) => {
      const phone = party as SimPhone;
      return {
        identity,
        name: phone.name,
        behavior: phone.settings.behavior ?? 'answer',
        settings: phone.settings,
        answerAfterSeconds: phone.settings.answerAfterSeconds ?? null,
        ringing: phone.pendingRings().map((call) => ({ callSid: call.sid, from: call.customParams.From || call.from })),
        activeCallSid: phone.active?.sid ?? null,
      };
    });
    const callers = [...this.callers.values()].map((caller) => ({
      callSid: caller.sid,
      from: caller.call.from,
      to: caller.call.to,
      status: caller.status,
      ended: caller.ended,
      heard: caller.heard,
      conference: caller.call.participant?.conf.name ?? null,
    }));
    const numbers = [...engine.numbers.values()].map((record) => ({ number: record.phoneNumber, voiceUrl: record.voiceUrl, voiceMethod: record.voiceMethod, smsUrl: record.smsUrl }));
    const faults = this.webhooks.faults.map((rule, index) => ({ index, match: rule.match ?? null, action: rule.action, remaining: rule.remaining ?? null, probability: rule.probability ?? null, hits: rule.hits }));
    return { ...engine.snapshot(), phones, callers, numbers, faults, devices: this.devices.snapshot(), webhooks: { sent: this.webhooks.sent, failed: this.webhooks.failed } };
  }

  injectFault(input: FaultInput): FaultRule {
    const rule: FaultRule = { match: input.match, action: input.action, remaining: input.times, probability: input.probability, hits: 0 };
    this.webhooks.faults.push(rule);
    return rule;
  }

  clearFaults(): void {
    this.webhooks.faults = [];
  }

  waitFor<T>(predicate: () => T | Promise<T>, options?: WaitForOptions): Promise<NonNullable<T>> {
    return waitFor(predicate, options);
  }

  reset(): void {
    this.clearFaults();
    this.callers.clear();
    this.engine.reset();
    this.devices.reset();
    this.timeline.reset();
  }

  async stop(): Promise<void> {
    await this.proxy?.close();
    this.devices.stop();
    this.engine.reset();
    await new Promise<void>((resolve) => {
      this.server.closeAllConnections?.();
      this.server.close(() => resolve());
    });
  }
}

export async function createTwilioSim(userOptions: TwilioSimOptions = {}): Promise<TwilioSim> {
  const options = resolveOptions(userOptions);
  const timeline = new Timeline();
  const webhooks = new Webhooks(options, timeline);
  const engine = new Engine(options, timeline, webhooks, userOptions.clock ?? realClock);
  engine.externalParty = new ExternalPhone(engine, options.externalPhone);
  let sim: TwilioSim | null = null;
  const server = await startRestServer(engine, options, timeline, (method, path, query, body) => (sim ? sim.handleControl(method, path, query, body) : Promise.resolve(null)), { snapshot: () => (sim ? sim.snapshot() : {}), openDeviceStream: (identity, write) => (sim ? sim.devices.openStream(identity, write) : null) });
  sim = new TwilioSim(engine, timeline, webhooks, server, options.accountSid, options.authToken);
  engine.publicUrl = sim.url;
  if (userOptions.proxy) sim.proxy = await startProxy(server, userOptions.proxy, timeline);
  return sim;
}
