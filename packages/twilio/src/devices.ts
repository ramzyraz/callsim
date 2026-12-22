import type { Timeline } from '@callsim/core';
import type { Engine } from './engine.js';
import type { SimPhone } from './phones.js';
import type { Call } from './types.js';

export type DeviceWriter = (event: string, data: unknown) => void;

export interface VoiceOptions {
  enforceTokenExpiry?: boolean;
  tokenWillExpireSeconds?: number;
  outboundVoiceUrl?: string | null;
}

export interface DeviceError {
  status: number;
  code: number;
  message: string;
}

interface DeviceState {
  identity: string;
  registered: boolean;
  tokenExp: number | null;
  streams: Set<DeviceWriter>;
  answered: Set<string>;
  local: Set<string>;
  timers: Set<unknown>;
  detach: () => void;
}

export function decodeToken(token: string): { identity: string | null; exp: number | null } {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'));
    const identity = payload?.grants?.identity ?? payload?.identity ?? null;
    return { identity: identity === null ? null : String(identity), exp: typeof payload?.exp === 'number' ? payload.exp : null };
  } catch {
    return { identity: null, exp: null };
  }
}

export class DeviceHub {
  readonly devices = new Map<string, DeviceState>();
  readonly rejectTokensFor = new Set<string>();

  constructor(
    private readonly engine: Engine,
    private readonly timeline: Timeline,
    private readonly phoneFor: (identity: string) => SimPhone,
    private readonly options: VoiceOptions = {}
  ) {
    this.offEngine = engine.onCall((type, call) => this.onEngineCall(type, call));
  }

  private readonly offEngine: () => void;

  private get enforceExpiry(): boolean {
    return this.options.enforceTokenExpiry ?? true;
  }

  private get willExpireMs(): number {
    return (this.options.tokenWillExpireSeconds ?? 10) * 1000;
  }

  private checkToken(token: string, fallbackIdentity?: string): { identity: string; exp: number | null } | DeviceError {
    const decoded = decodeToken(token);
    const identity = decoded.identity ?? fallbackIdentity ?? null;
    if (!identity) return { status: 400, code: 20101, message: 'Invalid Access Token: no identity in the token (callsim accepts unsigned or unverified tokens, but needs grants.identity)' };
    if (this.rejectTokensFor.has('*') || this.rejectTokensFor.has(identity)) return { status: 401, code: 20101, message: 'Invalid Access Token (rejected on demand by callsim)' };
    if (this.enforceExpiry && decoded.exp !== null && decoded.exp * 1000 <= this.engine.clock.now()) return { status: 401, code: 20104, message: 'Access Token expired or expiration date invalid' };
    return { identity, exp: decoded.exp };
  }

  register(token: string, fallbackIdentity?: string): { identity: string; expiresAt: number | null } | DeviceError {
    const checked = this.checkToken(token, fallbackIdentity);
    if ('status' in checked) {
      this.timeline.record('device', `register refused: ${checked.message}`);
      return checked;
    }
    let state = this.devices.get(checked.identity);
    if (!state) {
      const phone = this.phoneFor(checked.identity);
      phone.settings = { ...phone.settings, behavior: 'ignore' };
      const created: DeviceState = { identity: checked.identity, registered: false, tokenExp: null, streams: new Set(), answered: new Set(), local: new Set(), timers: new Set(), detach: () => undefined };
      const listener = (type: 'ring' | 'answered' | 'ended', call: Call) => this.onPhoneEvent(created, type, call);
      phone.listeners.add(listener);
      created.detach = () => phone.listeners.delete(listener);
      this.devices.set(checked.identity, created);
      state = created;
    }
    this.activate(state, checked.exp);
    this.timeline.record('device', `${state.identity} registered in the browser${checked.exp ? `, token expires ${new Date(checked.exp * 1000).toISOString()}` : ''}`);
    return { identity: state.identity, expiresAt: checked.exp };
  }

  updateToken(identity: string, token: string): { identity: string; expiresAt: number | null } | DeviceError {
    const state = this.devices.get(identity);
    if (!state) return { status: 404, code: 31000, message: `no registered device for ${identity}` };
    const checked = this.checkToken(token, identity);
    if ('status' in checked) {
      this.timeline.record('device', `${identity} token update refused: ${checked.message}`);
      return checked;
    }
    if (checked.identity !== identity) return { status: 400, code: 20101, message: 'token identity does not match the registered device' };
    const wasRegistered = state.registered;
    this.activate(state, checked.exp);
    this.timeline.record('device', `${identity} token updated${checked.exp ? `, now expires ${new Date(checked.exp * 1000).toISOString()}` : ''}`);
    if (!wasRegistered) this.replayRinging(state);
    return { identity, expiresAt: checked.exp };
  }

  unregister(identity: string): void {
    const state = this.devices.get(identity);
    if (!state) return;
    this.clearTimers(state);
    state.detach();
    this.emit(state, 'unregistered', {});
    this.devices.delete(identity);
    this.timeline.record('device', `${identity} destroyed`);
  }

  openStream(identity: string, write: DeviceWriter): (() => void) | null {
    const state = this.devices.get(identity);
    if (!state) return null;
    state.streams.add(write);
    write('registered', { identity, expiresAt: state.tokenExp });
    this.replayRinging(state);
    return () => state.streams.delete(write);
  }

  accept(identity: string, callSid: string): boolean {
    const state = this.devices.get(identity);
    const ok = state ? this.phoneFor(identity).answer(callSid) : false;
    if (ok) this.timeline.record('device', `${identity} accepted ${callSid.slice(0, 10)}… in the browser`, { callSid });
    return ok;
  }

  reject(identity: string, callSid: string): boolean {
    const state = this.devices.get(identity);
    if (!state) return false;
    state.local.add(callSid);
    const ok = this.phoneFor(identity).decline(callSid);
    if (ok) this.timeline.record('device', `${identity} rejected ${callSid.slice(0, 10)}… in the browser`, { callSid });
    return ok;
  }

  disconnect(identity: string, callSid: string): boolean {
    const state = this.devices.get(identity);
    const call = this.engine.calls.get(callSid);
    if (!state || !call || call.ended) return false;
    state.local.add(callSid);
    this.timeline.record('device', `${identity} disconnected ${callSid.slice(0, 10)}… in the browser`, { callSid });
    this.engine.endCall(call, 'completed', 'browser device hangs up').catch(() => undefined);
    return true;
  }

  async connect(identity: string, params: Record<string, string>): Promise<{ callSid: string } | DeviceError> {
    const state = this.devices.get(identity);
    if (!state || !state.registered) return { status: 400, code: 31000, message: `device ${identity} is not registered` };
    const call = await this.engine.startClientOutbound(identity, params);
    return { callSid: call.sid };
  }

  private onEngineCall(type: 'ringing' | 'answered' | 'ended', call: Call): void {
    if (call.kind !== 'client-outbound') return;
    const state = this.devices.get(call.from.slice(7));
    if (!state) return;
    if (type === 'ringing') this.emit(state, 'ringing', { callSid: call.sid });
    else if (type === 'answered') {
      state.answered.add(call.sid);
      this.emit(state, 'accept', { callSid: call.sid });
    } else {
      state.answered.delete(call.sid);
      if (state.local.delete(call.sid)) return;
      this.emit(state, 'disconnect', { callSid: call.sid, status: call.status });
    }
  }

  note(identity: string, text: string, callSid?: string): void {
    this.timeline.record('device', `${identity} ${text}`, callSid ? { callSid } : undefined);
  }

  fireTokenWillExpire(identity: string): boolean {
    const state = this.devices.get(identity);
    if (!state) return false;
    this.emit(state, 'tokenWillExpire', {});
    this.timeline.record('device', `${identity} tokenWillExpire fired`);
    return true;
  }

  expireToken(identity: string): boolean {
    const state = this.devices.get(identity);
    if (!state) return false;
    this.clearTimers(state);
    state.registered = false;
    this.emit(state, 'error', { code: 20104, message: 'Access Token expired or expiration date invalid' });
    this.emit(state, 'unregistered', {});
    this.timeline.record('device', `${identity} token expired; device unregistered, calls to it will not ring`);
    return true;
  }

  fireError(identity: string, code: number, message: string): boolean {
    const state = this.devices.get(identity);
    if (!state) return false;
    this.emit(state, 'error', { code, message });
    this.timeline.record('device', `${identity} error ${code} fired: ${message}`);
    return true;
  }

  snapshot() {
    return [...this.devices.values()].map((state) => ({ identity: state.identity, registered: state.registered, tokenExpiresAt: state.tokenExp, connections: state.streams.size }));
  }

  reset(): void {
    for (const state of this.devices.values()) {
      state.answered.clear();
      state.local.clear();
    }
  }

  stop(): void {
    this.offEngine();
    for (const state of this.devices.values()) {
      this.clearTimers(state);
      state.detach();
    }
    this.devices.clear();
  }

  private activate(state: DeviceState, exp: number | null): void {
    this.clearTimers(state);
    state.tokenExp = exp;
    const wasRegistered = state.registered;
    state.registered = true;
    if (exp !== null) {
      const now = this.engine.clock.now();
      const warnIn = Math.max(0, exp * 1000 - this.willExpireMs - now);
      this.arm(state, warnIn, () => this.fireTokenWillExpire(state.identity));
      if (this.enforceExpiry) this.arm(state, Math.max(0, exp * 1000 - now), () => this.expireToken(state.identity));
    }
    if (!wasRegistered) this.emit(state, 'registered', { identity: state.identity, expiresAt: exp });
  }

  private arm(state: DeviceState, delayMs: number, fn: () => void): void {
    const timer = this.engine.clock.setTimeout(() => {
      state.timers.delete(timer);
      fn();
    }, delayMs);
    state.timers.add(timer);
  }

  private clearTimers(state: DeviceState): void {
    for (const timer of state.timers) this.engine.clock.clearTimeout(timer);
    state.timers.clear();
  }

  private emit(state: DeviceState, event: string, data: unknown): void {
    for (const write of state.streams) write(event, data);
  }

  private incomingPayload(call: Call) {
    return { callSid: call.sid, parameters: { ...call.customParams, CallSid: call.sid, From: call.customParams.From || call.from, To: call.to, AccountSid: this.engine.options.accountSid, Direction: 'inbound' } };
  }

  private replayRinging(state: DeviceState): void {
    if (!state.registered) return;
    for (const call of this.phoneFor(state.identity).pendingRings()) this.emit(state, 'incoming', this.incomingPayload(call));
  }

  private onPhoneEvent(state: DeviceState, type: 'ring' | 'answered' | 'ended', call: Call): void {
    if (type === 'ring') {
      if (!state.registered) {
        this.timeline.record('warn', `${state.identity} has an expired or unregistered browser device; ${call.sid.slice(0, 10)}… rings out unseen`);
        return;
      }
      this.emit(state, 'incoming', this.incomingPayload(call));
    } else if (type === 'answered') {
      state.answered.add(call.sid);
    } else {
      const wasAnswered = state.answered.delete(call.sid);
      if (state.local.delete(call.sid)) return;
      this.emit(state, wasAnswered ? 'disconnect' : 'cancel', { callSid: call.sid, status: call.status });
    }
  }
}
