/*
 * callsim stand-in for the Twilio Voice JS SDK (@twilio/voice-sdk).
 * Drop-in for: import { Device, Call } from '@twilio/voice-sdk'
 * No real audio or WebRTC: it signals a callsim server over fetch + EventSource.
 *
 * Where is the simulator? First match wins:
 *   new Device(token, { callsimUrl })  |  globalThis.__CALLSIM_URL__  |  localStorage 'callsim.url'
 *   the origin this file was served from (/_callsim/sdk/voice-sdk.js)  |  http://127.0.0.1:4010
 */

class Emitter {
  constructor() {
    this._handlers = new Map();
  }
  on(event, handler) {
    if (!this._handlers.has(event)) this._handlers.set(event, new Set());
    this._handlers.get(event).add(handler);
    return this;
  }
  addListener(event, handler) {
    return this.on(event, handler);
  }
  once(event, handler) {
    const wrapper = (...args) => {
      this.off(event, wrapper);
      handler(...args);
    };
    wrapper._original = handler;
    return this.on(event, wrapper);
  }
  off(event, handler) {
    const set = this._handlers.get(event);
    if (!set) return this;
    for (const item of [...set]) if (item === handler || item._original === handler) set.delete(item);
    return this;
  }
  removeListener(event, handler) {
    return this.off(event, handler);
  }
  removeAllListeners(event) {
    if (event === undefined) this._handlers.clear();
    else this._handlers.delete(event);
    return this;
  }
  listenerCount(event) {
    return this._handlers.get(event)?.size ?? 0;
  }
  emit(event, ...args) {
    const set = this._handlers.get(event);
    if (!set || set.size === 0) return false;
    for (const handler of [...set]) {
      try {
        handler(...args);
      } catch (err) {
        console.error(`[callsim voice-sdk] handler for "${event}" threw`, err);
      }
    }
    return true;
  }
}

export class TwilioError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'TwilioError';
    this.code = code;
    this.description = message;
    this.explanation = message;
  }
}

function resolveBase(options) {
  if (options && options.callsimUrl) return String(options.callsimUrl).replace(/\/$/, '');
  if (globalThis.__CALLSIM_URL__) return String(globalThis.__CALLSIM_URL__).replace(/\/$/, '');
  try {
    const stored = globalThis.localStorage?.getItem('callsim.url');
    if (stored) return stored.replace(/\/$/, '');
  } catch {}
  try {
    const here = new URL(import.meta.url);
    if (here.pathname.startsWith('/_callsim/')) return here.origin;
  } catch {}
  return 'http://127.0.0.1:4010';
}

function decodeIdentity(token) {
  try {
    const part = String(token).split('.')[1];
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/'));
    const payload = JSON.parse(json);
    return payload?.grants?.identity ?? payload?.identity ?? null;
  } catch {
    return null;
  }
}

const quiet = (promise) => promise.catch(() => undefined);

async function post(base, path, body) {
  const response = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  let payload = null;
  try {
    payload = await response.json();
  } catch {}
  return { ok: response.ok, status: response.status, payload };
}

export class Call extends Emitter {
  constructor(device, payload, direction) {
    super();
    this._device = device;
    this._sid = payload.callSid;
    this._status = 'pending';
    this._muted = false;
    this.direction = direction;
    this.parameters = { ...(payload.parameters || {}) };
    this.customParameters = new Map(Object.entries(payload.parameters || {}).filter(([key]) => !['CallSid', 'From', 'To', 'AccountSid', 'Direction'].includes(key)));
    this.outboundConnectionId = undefined;
  }

  status() {
    return this._status;
  }
  isMuted() {
    return this._muted;
  }
  getSid() {
    return this._sid;
  }

  async accept() {
    if (this._status !== 'pending') return;
    this._status = 'connecting';
    const result = await post(this._device._base, `/_callsim/devices/${encodeURIComponent(this._device.identity)}/calls/${this._sid}/accept`, {});
    if (!result.ok || !result.payload?.ok) {
      this._status = 'closed';
      this.emit('cancel');
      this._device._forget(this);
      return;
    }
    if (this._status === 'closed') return;
    this._status = 'open';
    this.emit('accept', this);
  }

  async reject() {
    if (this._status !== 'pending') return;
    this._status = 'closed';
    this._device._forget(this);
    await quiet(post(this._device._base, `/_callsim/devices/${encodeURIComponent(this._device.identity)}/calls/${this._sid}/reject`, {}));
    this.emit('reject');
  }

  ignore() {
    if (this._status !== 'pending') return;
    this._status = 'closed';
    this._device._forget(this);
    this.emit('cancel');
  }

  disconnect() {
    if (this._status === 'closed') return;
    const wasPending = this._status === 'pending';
    this._status = 'closed';
    this._device._forget(this);
    if (wasPending) {
      quiet(post(this._device._base, `/_callsim/devices/${encodeURIComponent(this._device.identity)}/calls/${this._sid}/reject`, {}));
      this.emit('reject');
      return;
    }
    quiet(post(this._device._base, `/_callsim/devices/${encodeURIComponent(this._device.identity)}/calls/${this._sid}/disconnect`, {}));
    this.emit('disconnect', this);
  }

  mute(shouldMute = true) {
    this._muted = Boolean(shouldMute);
    quiet(post(this._device._base, `/_callsim/devices/${encodeURIComponent(this._device.identity)}/calls/${this._sid}/mute`, { muted: this._muted }));
    this.emit('mute', this._muted, this);
  }

  sendDigits(digits) {
    quiet(post(this._device._base, `/_callsim/devices/${encodeURIComponent(this._device.identity)}/calls/${this._sid}/digits`, { digits: String(digits) }));
  }

  getLocalStream() {
    return undefined;
  }
  getRemoteStream() {
    return undefined;
  }
  postFeedback() {
    return Promise.resolve();
  }

  _remoteEnded(kind) {
    if (this._status === 'closed') return;
    this._status = 'closed';
    this._device._forget(this);
    this.emit(kind, kind === 'disconnect' ? this : undefined);
  }
}

Call.Codec = { Opus: 'opus', PCMU: 'pcmu' };
Call.State = { Closed: 'closed', Connecting: 'connecting', Open: 'open', Pending: 'pending', Reconnecting: 'reconnecting', Ringing: 'ringing' };
Call.CancellationReason = {};
Call.Error = {};

class OutputDeviceSet {
  constructor() {
    this._ids = new Set(['default']);
  }
  set(ids) {
    this._ids = new Set(Array.isArray(ids) ? ids : [ids]);
    return Promise.resolve();
  }
  get() {
    return new Set(this._ids);
  }
  test() {
    return Promise.resolve();
  }
}

class AudioHelper extends Emitter {
  constructor() {
    super();
    this._sounds = { incoming: true, outgoing: true, disconnect: true };
    this._inputDevice = null;
    this.speakerDevices = new OutputDeviceSet();
    this.ringtoneDevices = new OutputDeviceSet();
    this.availableInputDevices = new Map();
    this.availableOutputDevices = new Map();
    this.isOutputSelectionSupported = true;
    this.isVolumeSupported = false;
    this.inputStream = null;
    this.audioConstraints = null;
  }
  _sound(name, enabled) {
    if (enabled === undefined) return this._sounds[name];
    this._sounds[name] = Boolean(enabled);
    return this;
  }
  incoming(enabled) {
    return this._sound('incoming', enabled);
  }
  outgoing(enabled) {
    return this._sound('outgoing', enabled);
  }
  disconnect(enabled) {
    return this._sound('disconnect', enabled);
  }
  get inputDevice() {
    return this._inputDevice;
  }
  setInputDevice(deviceId) {
    this._inputDevice = deviceId ? { deviceId, label: String(deviceId), kind: 'audioinput', groupId: '' } : null;
    return Promise.resolve();
  }
  unsetInputDevice() {
    this._inputDevice = null;
    return Promise.resolve();
  }
  setAudioConstraints(constraints) {
    this.audioConstraints = constraints || null;
    return Promise.resolve();
  }
  unsetAudioConstraints() {
    this.audioConstraints = null;
    return Promise.resolve();
  }
}

export class Device extends Emitter {
  constructor(token, options = {}) {
    super();
    this._token = token;
    this._options = options;
    this._base = resolveBase(options);
    this._state = 'unregistered';
    this._source = null;
    this._calls = new Map();
    this._early = new Map();
    this.identity = options.identity || decodeIdentity(token);
    this.edge = options.edge ?? null;
    this._audio = new AudioHelper();
  }

  get state() {
    return this._state;
  }
  get token() {
    return this._token;
  }
  get calls() {
    return [...this._calls.values()];
  }
  get isBusy() {
    return this.calls.some((call) => call.status() === 'open' || call.status() === 'connecting');
  }
  static get isSupported() {
    return true;
  }
  static get version() {
    return 'callsim';
  }
  static get packageName() {
    return '@twilio/voice-sdk';
  }
  get audio() {
    return this._audio;
  }

  _fail(code, message) {
    const error = new TwilioError(code, message);
    this.emit('error', error, undefined);
    return error;
  }

  async register() {
    if (this._state === 'registered' || this._state === 'registering') return;
    this._state = 'registering';
    this.emit('registering');
    const result = await post(this._base, '/_callsim/devices', { token: this._token, identity: this._options.identity }).catch(() => null);
    if (!result) {
      this._state = 'unregistered';
      throw this._fail(31005, `callsim is not reachable at ${this._base}`);
    }
    if (!result.ok) {
      this._state = 'unregistered';
      throw this._fail(result.payload?.code ?? 31000, result.payload?.message ?? 'registration failed');
    }
    this.identity = result.payload.identity;
    await this._open();
  }

  _open() {
    return new Promise((resolve, reject) => {
      const source = new EventSource(`${this._base}/_callsim/devices/${encodeURIComponent(this.identity)}/events`);
      this._source = source;
      let first = true;
      source.addEventListener('registered', () => {
        this._state = 'registered';
        this.emit('registered');
        if (first) {
          first = false;
          resolve();
        }
      });
      source.addEventListener('unregistered', () => {
        this._state = 'unregistered';
        this.emit('unregistered');
      });
      source.addEventListener('incoming', (event) => this._incoming(JSON.parse(event.data)));
      source.addEventListener('cancel', (event) => this._remote(JSON.parse(event.data), 'cancel'));
      source.addEventListener('disconnect', (event) => this._remote(JSON.parse(event.data), 'disconnect'));
      source.addEventListener('ringing', (event) => this._outbound('ringing', JSON.parse(event.data)));
      source.addEventListener('accept', (event) => this._outbound('accept', JSON.parse(event.data)));
      source.addEventListener('tokenWillExpire', () => this.emit('tokenWillExpire', this));
      source.addEventListener('error', (event) => {
        if (event && typeof event.data === 'string') {
          const data = JSON.parse(event.data);
          this._fail(data.code, data.message);
          if (first) {
            first = false;
            reject(new TwilioError(data.code, data.message));
          }
        }
      });
      source.onerror = () => {
        if (first && source.readyState === 2) {
          first = false;
          this._state = 'unregistered';
          reject(this._fail(31005, 'lost the connection to callsim'));
        }
      };
    });
  }

  _incoming(payload) {
    if (this._calls.has(payload.callSid)) return;
    const call = new Call(this, payload, 'INCOMING');
    this._calls.set(payload.callSid, call);
    this.emit('incoming', call);
  }

  _remote(payload, kind) {
    const call = this._calls.get(payload.callSid);
    if (call) call._remoteEnded(kind);
    else this._buffer(payload.callSid, kind, payload);
  }

  _outbound(kind, payload) {
    const call = this._calls.get(payload.callSid);
    if (!call) return this._buffer(payload.callSid, kind, payload);
    if (kind === 'ringing' && call._status === 'connecting') {
      call._status = 'ringing';
      call.emit('ringing', false);
    } else if (kind === 'accept' && call._status !== 'closed' && call._status !== 'open') {
      call._status = 'open';
      call.emit('accept', call);
    } else if (kind === 'disconnect') call._remoteEnded('disconnect');
  }

  _buffer(sid, kind, payload) {
    if (!this._early.has(sid)) this._early.set(sid, []);
    this._early.get(sid).push([kind, payload]);
    setTimeout(() => this._early.delete(sid), 10000);
  }

  _forget(call) {
    this._calls.delete(call.getSid());
  }

  async unregister() {
    this._source?.close();
    this._source = null;
    if (this._state !== 'unregistered') {
      this._state = 'unregistered';
      this.emit('unregistered');
    }
  }

  async updateToken(token) {
    this._token = token;
    if (this._state !== 'registered' && this._state !== 'unregistered') return;
    if (!this.identity) return;
    const result = await post(this._base, `/_callsim/devices/${encodeURIComponent(this.identity)}/token`, { token }).catch(() => null);
    if (!result) {
      this._fail(31005, `callsim is not reachable at ${this._base}`);
      return;
    }
    if (!result.ok) this._fail(result.payload?.code ?? 20101, result.payload?.message ?? 'token refused');
  }

  async connect(connectOptions = {}) {
    if (this._state !== 'registered') throw this._fail(31000, 'Device must be registered before connect()');
    const params = { ...(connectOptions.params || {}) };
    const result = await post(this._base, `/_callsim/devices/${encodeURIComponent(this.identity)}/connect`, { params }).catch(() => null);
    if (!result) throw this._fail(31005, `callsim is not reachable at ${this._base}`);
    if (!result.ok) throw this._fail(result.payload?.code ?? 31000, result.payload?.message ?? 'connect failed');
    const call = new Call(this, { callSid: result.payload.callSid, parameters: { ...params, CallSid: result.payload.callSid } }, 'OUTGOING');
    call._status = 'connecting';
    this._calls.set(call.getSid(), call);
    for (const [kind, payload] of this._early.get(call.getSid()) ?? []) this._outbound(kind, payload);
    this._early.delete(call.getSid());
    return call;
  }

  disconnectAll() {
    for (const call of this.calls) call.disconnect();
  }

  destroy() {
    this.disconnectAll();
    this._source?.close();
    this._source = null;
    this._state = 'destroyed';
    this.emit('unregistered');
    if (this.identity) fetch(`${this._base}/_callsim/devices/${encodeURIComponent(this.identity)}`, { method: 'DELETE' }).catch(() => undefined);
  }
}

Device.State = { Destroyed: 'destroyed', Unregistered: 'unregistered', Registering: 'registering', Registered: 'registered' };
Device.EventName = { Error: 'error', Incoming: 'incoming', Registered: 'registered', Registering: 'registering', TokenWillExpire: 'tokenWillExpire', Unregistered: 'unregistered' };

export default { Device, Call, TwilioError };
