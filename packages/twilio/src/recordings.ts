import { randomBytes } from 'node:crypto';
import type { Clock, Timeline } from '@callsim/core';
import type { ResolvedOptions } from './options.js';
import type { Webhooks } from './webhooks.js';
import type { Call } from './types.js';

const hex = (n: number) => randomBytes(Math.ceil(n / 2)).toString('hex').slice(0, n);
const rfc2822 = (ms: number | null) => (ms === null ? null : new Date(ms).toUTCString().replace('GMT', '+0000'));

export type RecordingSource = 'DialVerb' | 'Conference' | 'RecordVerb' | 'StartCallRecordingAPI' | 'StartConferenceRecordingAPI' | 'OutboundAPI';
export type RecordingStatus = 'in-progress' | 'paused' | 'stopped' | 'completed' | 'absent' | 'failed';

export interface RecordingCallback {
  url: string;
  events: string[];
  method: string;
}

export interface Recording {
  sid: string;
  callSid: string | null;
  conferenceSid: string | null;
  source: RecordingSource;
  channels: 1 | 2;
  track: 'inbound' | 'outbound' | 'both';
  status: RecordingStatus;
  created: number;
  startedAt: number;
  stoppedAt: number | null;
  durationSeconds: number | null;
  callback: RecordingCallback | null;
  errorCode: number | null;
  deleted: boolean;
  timer: unknown;
  readyAt: number | null;
}

export interface RecordingSpec {
  call?: Call | null;
  conferenceSid?: string | null;
  source: RecordingSource;
  dual?: boolean;
  track?: 'inbound' | 'outbound' | 'both';
  callback?: RecordingCallback | null;
}

export interface RecordingDeps {
  options: ResolvedOptions;
  timeline: Timeline;
  webhooks: Webhooks;
  clock: Clock;
  ms: (seconds: number) => number;
  baseUrl: () => string | null;
}

export function recordingCallbackFrom(attrs: Record<string, string>): RecordingCallback | null {
  const url = attrs.recordingStatusCallback;
  if (!url) return null;
  const events = (attrs.recordingStatusCallbackEvent || 'completed').split(/[\s,]+/).filter(Boolean);
  return { url, events, method: attrs.recordingStatusCallbackMethod || 'POST' };
}

export function recordingFromAttr(value: string | undefined): { start: 'ringing' | 'answer' | 'start' | null; dual: boolean } {
  if (!value || value === 'do-not-record') return { start: null, dual: false };
  const dual = value.endsWith('-dual');
  if (value.startsWith('record-from-ringing')) return { start: 'ringing', dual };
  if (value.startsWith('record-from-start')) return { start: 'start', dual };
  return { start: 'answer', dual };
}

export class Recordings {
  readonly items = new Map<string, Recording>();

  constructor(private readonly deps: RecordingDeps) {}

  start(spec: RecordingSpec): Recording {
    const now = this.deps.clock.now();
    const rec: Recording = {
      sid: 'RE' + hex(32),
      callSid: spec.call?.sid ?? null,
      conferenceSid: spec.conferenceSid ?? null,
      source: spec.source,
      channels: spec.dual ? 2 : 1,
      track: spec.track ?? 'both',
      status: 'in-progress',
      created: now,
      startedAt: now,
      stoppedAt: null,
      durationSeconds: null,
      callback: spec.callback ?? null,
      errorCode: null,
      deleted: false,
      timer: null,
      readyAt: null,
    };
    this.items.set(rec.sid, rec);
    this.deps.timeline.record('recording', `${rec.sid.slice(0, 10)}… started (${rec.source}, ${rec.channels} channel${rec.channels === 2 ? 's' : ''})`, { recordingSid: rec.sid, callSid: rec.callSid });
    this.notify(rec, 'in-progress').catch(() => undefined);
    return rec;
  }

  pause(rec: Recording): void {
    if (rec.status === 'in-progress') rec.status = 'paused';
  }

  resume(rec: Recording): void {
    if (rec.status === 'paused') rec.status = 'in-progress';
  }

  stop(rec: Recording, reason: string, delaySeconds = this.deps.options.recording.completedDelaySeconds): void {
    if (rec.status !== 'in-progress' && rec.status !== 'paused') return;
    rec.status = 'stopped';
    rec.stoppedAt = this.deps.clock.now();
    rec.durationSeconds = Math.max(1, Math.round((rec.stoppedAt - rec.startedAt) / 1000));
    this.deps.timeline.record('recording', `${rec.sid.slice(0, 10)}… stopped (${reason}); finishes in ${delaySeconds}s`, { recordingSid: rec.sid, callSid: rec.callSid });
    this.deps.timeline.record('recording', `${rec.sid.slice(0, 10)}… queued`, { recordingSid: rec.sid });
    rec.timer = this.deps.clock.setTimeout(() => {
      rec.timer = null;
      this.finalize(rec).catch(() => undefined);
    }, this.deps.ms(delaySeconds));
  }

  async finishNow(rec: Recording, durationSeconds: number): Promise<void> {
    rec.stoppedAt = this.deps.clock.now();
    rec.durationSeconds = Math.max(1, durationSeconds);
    rec.status = 'stopped';
    await this.finalize(rec);
  }

  stopForCall(callSid: string, reason: string): void {
    for (const rec of this.items.values()) if (rec.callSid === callSid && rec.conferenceSid === null && rec.source !== 'RecordVerb') this.stop(rec, reason);
  }

  stopForConference(conferenceSid: string, reason: string): void {
    for (const rec of this.items.values()) if (rec.conferenceSid === conferenceSid) this.stop(rec, reason);
  }

  forCall(callSid: string): Recording[] {
    return [...this.items.values()].filter((rec) => !rec.deleted && rec.callSid === callSid);
  }

  forConference(conferenceSid: string): Recording[] {
    return [...this.items.values()].filter((rec) => !rec.deleted && rec.conferenceSid === conferenceSid);
  }

  remove(rec: Recording): void {
    rec.deleted = true;
    if (rec.timer) this.deps.clock.clearTimeout(rec.timer);
    this.items.delete(rec.sid);
    this.deps.timeline.record('recording', `${rec.sid.slice(0, 10)}… deleted`, { recordingSid: rec.sid });
  }

  reset(): void {
    for (const rec of this.items.values()) if (rec.timer) this.deps.clock.clearTimeout(rec.timer);
    this.items.clear();
  }

  url(rec: Recording): string {
    const base = this.deps.options.recording.urlHost === 'twilio' ? null : this.deps.baseUrl();
    return `${base ?? 'https://api.twilio.com'}/2010-04-01/Accounts/${this.deps.options.accountSid}/Recordings/${rec.sid}`;
  }

  params(rec: Recording, status: RecordingStatus): Record<string, unknown> {
    const params: Record<string, unknown> = {
      AccountSid: this.deps.options.accountSid,
      RecordingSid: rec.sid,
      RecordingUrl: this.url(rec),
      RecordingStatus: status,
      RecordingDuration: String(rec.durationSeconds ?? 0),
      RecordingChannels: String(rec.channels),
      RecordingSource: rec.source,
      RecordingStartTime: rfc2822(rec.startedAt),
      ErrorCode: '0',
    };
    if (rec.source !== 'Conference') params.RecordingTrack = rec.track;
    if (rec.callSid) params.CallSid = rec.callSid;
    if (rec.conferenceSid) params.ConferenceSid = rec.conferenceSid;
    if (status === 'failed') params.ErrorCode = String(rec.errorCode ?? this.deps.options.recording.failureErrorCode);
    return params;
  }

  private async finalize(rec: Recording): Promise<void> {
    if (rec.deleted) return;
    const outcome = this.deps.options.recording.outcome;
    rec.status = outcome;
    rec.readyAt = this.deps.clock.now() + this.deps.ms(this.deps.options.recording.mediaReadyDelaySeconds);
    if (outcome === 'absent') rec.durationSeconds = 0;
    if (outcome === 'failed') rec.errorCode = this.deps.options.recording.failureErrorCode;
    this.deps.timeline.record('recording', `${rec.sid.slice(0, 10)}… ${outcome} (${rec.durationSeconds}s)`, { recordingSid: rec.sid, callSid: rec.callSid });
    await this.notify(rec, outcome);
  }

  private async notify(rec: Recording, status: RecordingStatus): Promise<void> {
    const cb = rec.callback;
    if (!cb) return;
    const wanted = status === 'failed' || cb.events.includes(status);
    if (!wanted) return;
    await this.deps.webhooks.post(cb.url, this.params(rec, status), { method: cb.method, label: `recording-status:${status}` });
  }

  json(rec: Recording) {
    const uri = `/2010-04-01/Accounts/${this.deps.options.accountSid}/Recordings/${rec.sid}.json`;
    return {
      account_sid: this.deps.options.accountSid,
      api_version: '2010-04-01',
      call_sid: rec.callSid,
      conference_sid: rec.conferenceSid,
      channels: rec.channels,
      date_created: rfc2822(rec.created),
      date_updated: rfc2822(rec.stoppedAt ?? rec.created),
      start_time: rfc2822(rec.startedAt),
      duration: rec.durationSeconds === null ? null : String(rec.durationSeconds),
      sid: rec.sid,
      price: null,
      price_unit: 'USD',
      status: rec.status,
      source: rec.source,
      error_code: rec.errorCode,
      encryption_details: null,
      uri,
      media_url: this.url(rec),
      subresource_uris: { add_on_results: `${uri.replace('.json', '')}/AddOnResults.json`, transcriptions: `${uri.replace('.json', '')}/Transcriptions.json` },
    };
  }

  isReady(rec: Recording): boolean {
    return rec.readyAt === null || this.deps.clock.now() >= rec.readyAt;
  }

  media(rec: Recording, extension: string): { contentType: string; body: Buffer } {
    const seconds = Math.min(Math.max(rec.durationSeconds ?? 1, 1), 2);
    if (extension === 'mp3') return { contentType: 'audio/mpeg', body: silentMp3(Math.round(seconds / 0.026)) };
    return { contentType: 'audio/x-wav', body: wav(seconds, rec.channels, this.deps.options.recording.mediaKind === 'tone') };
  }
}

function wav(seconds: number, channels: number, tone: boolean): Buffer {
  const rate = 8000;
  const samples = Math.round(seconds * rate);
  const data = Buffer.alloc(samples * channels * 2);
  if (tone) {
    for (let i = 0; i < samples; i += 1) {
      const value = Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 3000);
      for (let c = 0; c < channels; c += 1) data.writeInt16LE(value, (i * channels + c) * 2);
    }
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

function silentMp3(frames: number): Buffer {
  const frame = Buffer.alloc(417);
  frame[0] = 0xff;
  frame[1] = 0xfb;
  frame[2] = 0x90;
  frame[3] = 0x00;
  return Buffer.concat(Array.from({ length: Math.max(1, frames) }, () => frame));
}
