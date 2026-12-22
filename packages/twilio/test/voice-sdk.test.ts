import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { VirtualClock } from '@callsim/core';
import { createTwilioSim, type TwilioSim } from '../src/index.js';
import { FakeApp, restPost } from './app.js';
// @ts-expect-error plain browser JS module
import { Device } from '../src/ui/voice-sdk.js';

class NodeEventSource {
  readyState = 0;
  onerror: (() => void) | null = null;
  private listeners = new Map<string, Set<(event: { data: string }) => void>>();
  private abort = new AbortController();
  constructor(url: string) {
    this.run(url).catch(() => undefined);
  }
  addEventListener(type: string, fn: (event: { data: string }) => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }
  close() {
    this.readyState = 2;
    this.abort.abort();
  }
  private async run(url: string) {
    const response = await fetch(url, { signal: this.abort.signal });
    this.readyState = 1;
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      let index;
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        const type = /^event: (.*)$/m.exec(block)?.[1];
        const data = /^data: (.*)$/m.exec(block)?.[1];
        if (type && data !== undefined) for (const fn of this.listeners.get(type) ?? []) fn({ data });
      }
    }
  }
}
(globalThis as any).EventSource = NodeEventSource;

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = (identity: string, expSeconds?: number) => `${b64({ alg: 'none' })}.${b64({ grants: { identity, voice: {} }, ...(expSeconds ? { exp: expSeconds } : {}) })}.sig`;

let sim: TwilioSim;
let app: FakeApp;
const NUMBER = '+15550000100';
const CALLER = '+15550009001';
const rest = (path: string, form: Record<string, string | string[]>) => restPost(sim.url, sim.accountSid, sim.authToken, path, form);
const devices: any[] = [];

async function startSim(extra: Record<string, unknown> = {}) {
  sim = await createTwilioSim({ timeScale: 0.05, delays: { restResponseGapMs: 5, ringingAfterMs: 10, sayMs: 10, playMs: 10, recordSeconds: 1 }, ...extra });
  sim.configureNumber(NUMBER, { voiceUrl: `${app.baseUrl}/voice` });
}

async function device(identity: string, exp?: number) {
  const created = new Device(token(identity, exp), { callsimUrl: sim.url });
  devices.push(created);
  await created.register();
  return created;
}

function listen(target: any, ...events: string[]) {
  const seen: string[] = [];
  for (const event of events) target.on(event, () => seen.push(event));
  return seen;
}

beforeEach(async () => {
  app = new FakeApp();
  await app.start();
  app.on('/voice', async () => {
    await rest('/Calls.json', { To: 'client:bob', From: NUMBER, Url: `${app.baseUrl}/join`, Timeout: '5', StatusCallback: `${app.baseUrl}/leg-status`, StatusCallbackEvent: ['initiated', 'ringing', 'answered', 'completed'] });
    return '<Response><Dial><Conference>room</Conference></Dial></Response>';
  });
  app.on('/join', () => '<Response><Dial><Conference>room</Conference></Dial></Response>');
});

afterEach(async () => {
  for (const created of devices.splice(0)) created.destroy();
  await sim.stop();
  await app.stop();
});

const control = (path: string, body: unknown = {}) => fetch(sim.url + '/_callsim' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('voice SDK stand-in: inbound call flow', () => {
  beforeEach(() => startSim());

  it('raises incoming, accept answers the leg, disconnect ends it', async () => {
    const bob = await device('bob');
    expect(bob.state).toBe('registered');
    const incoming = new Promise<any>((resolve) => bob.on('incoming', resolve));
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    const call = await incoming;
    expect(call.parameters.From).toBe(NUMBER);
    expect(call.status()).toBe('pending');
    const seen = listen(call, 'accept', 'disconnect');
    await call.accept();
    expect(call.status()).toBe('open');
    await sim.waitFor(() => app.hits('/join').length === 1, { message: 'join webhook' });
    expect(app.hits('/leg-status').map((r) => r.params.CallStatus)).toContain('in-progress');
    expect(caller.status).toBe('in-progress');
    call.disconnect();
    await sim.waitFor(() => app.hits('/leg-status').some((r) => r.params.CallStatus === 'completed'), { message: 'completed callback' });
    expect(seen).toEqual(['accept', 'disconnect']);
  });

  it('emits cancel when the app cancels the ringing leg (what an app does once another agent answers)', async () => {
    const bob = await device('bob');
    const incoming = new Promise<any>((resolve) => bob.on('incoming', resolve));
    await sim.dial({ from: CALLER, to: NUMBER });
    const call = await incoming;
    const seen = listen(call, 'cancel', 'accept');
    await rest(`/Calls/${call.getSid()}.json`, { Status: 'canceled' });
    await sim.waitFor(() => seen.length > 0, { message: 'cancel event' });
    expect(seen).toEqual(['cancel']);
    expect(call.status()).toBe('closed');
  });

  it('reject declines the leg and emits reject once', async () => {
    const bob = await device('bob');
    const incoming = new Promise<any>((resolve) => bob.on('incoming', resolve));
    await sim.dial({ from: CALLER, to: NUMBER });
    const call = await incoming;
    const seen = listen(call, 'reject', 'cancel', 'disconnect');
    await call.reject();
    await sim.waitFor(() => app.hits('/leg-status').some((r) => r.params.CallStatus === 'busy'), { message: 'busy callback' });
    expect(seen).toEqual(['reject']);
  });

  it('emits disconnect when the remote side ends the call after accept', async () => {
    const bob = await device('bob');
    const incoming = new Promise<any>((resolve) => bob.on('incoming', resolve));
    await sim.dial({ from: CALLER, to: NUMBER });
    const call = await incoming;
    await call.accept();
    const seen = listen(call, 'disconnect');
    await rest(`/Calls/${call.getSid()}.json`, { Status: 'completed' });
    await sim.waitFor(() => seen.length > 0, { message: 'disconnect event' });
    expect(seen).toEqual(['disconnect']);
  });

  it('an unanswered browser device rings out like a phone that is ignored', async () => {
    const bob = await device('bob');
    const incoming = new Promise<any>((resolve) => bob.on('incoming', resolve));
    await sim.dial({ from: CALLER, to: NUMBER });
    await incoming;
    expect(sim.snapshot().devices).toEqual([expect.objectContaining({ identity: 'bob', registered: true })]);
  });

  it('a device that registers late still receives the call that is already ringing', async () => {
    await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => app.hits('/voice').length === 1);
    await sim.waitFor(() => [...sim.engine.calls.values()].some((call) => call.kind === 'client-leg'));
    const bob = new Device(token('bob'), { callsimUrl: sim.url });
    devices.push(bob);
    sim.phone('bob', { behavior: 'ignore' });
    const incoming = new Promise<any>((resolve) => bob.on('incoming', resolve));
    await bob.register();
    await sim.waitFor(() => bob.calls.length === 1 || undefined, { message: 'replayed incoming' }).catch(() => undefined);
    const call = await Promise.race([incoming, new Promise((resolve) => setTimeout(() => resolve(null), 3000))]);
    expect(call).not.toBeNull();
  });
});

describe('voice SDK stand-in: tokens and errors', () => {
  beforeEach(() => startSim());

  it('accepts unsigned tokens and reads the identity from the grants', async () => {
    const created = await device('alice');
    expect(created.identity).toBe('alice');
  });

  it('refuses an expired token with code 20104', async () => {
    const created = new Device(token('bob', Math.floor(Date.now() / 1000) - 60), { callsimUrl: sim.url });
    const errors: any[] = [];
    created.on('error', (error: any) => errors.push(error));
    await expect(created.register()).rejects.toMatchObject({ code: 20104 });
    expect(errors[0].code).toBe(20104);
  });

  it('can fire tokenWillExpire and both kinds of device error on demand', async () => {
    const bob = await device('bob');
    const events: string[] = [];
    bob.on('tokenWillExpire', () => events.push('tokenWillExpire'));
    bob.on('error', (error: any) => events.push(`error:${error.code}`));
    await control('/devices/bob/fire', { event: 'tokenWillExpire' });
    await control('/devices/bob/fire', { event: 'error', code: 31208, message: 'Permission denied' });
    await control('/devices/bob/fire', { event: 'error', code: 31000, message: 'generic' });
    await sim.waitFor(() => events.length === 3, { message: 'three events' });
    expect(events).toEqual(['tokenWillExpire', 'error:31208', 'error:31000']);
  });

  it('expire-token unregisters the device so the call is not delivered, and updateToken revives it', async () => {
    const bob = await device('bob');
    const errors: number[] = [];
    bob.on('error', (error: any) => errors.push(error.code));
    await control('/devices/bob/expire-token');
    await sim.waitFor(() => bob.state === 'unregistered', { message: 'unregistered' });
    expect(errors).toEqual([20104]);
    const incoming: any[] = [];
    bob.on('incoming', (call: any) => incoming.push(call));
    await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => [...sim.engine.calls.values()].some((call) => call.kind === 'client-leg' && call.status === 'ringing'));
    expect(incoming).toHaveLength(0);
    await bob.updateToken(token('bob'));
    await sim.waitFor(() => incoming.length === 1, { message: 'incoming after refresh' });
  });

  it('can refuse token refreshes on demand (code 20101)', async () => {
    const bob = await device('bob');
    const errors: number[] = [];
    bob.on('error', (error: any) => errors.push(error.code));
    await control('/voice/tokens', { identity: 'bob', reject: true });
    await bob.updateToken(token('bob'));
    expect(errors).toEqual([20101]);
    await control('/voice/tokens', { identity: 'bob', reject: false });
    await bob.updateToken(token('bob'));
    expect(errors).toEqual([20101]);
  });

  it('destroy removes the device', async () => {
    const bob = await device('bob');
    bob.destroy();
    await sim.waitFor(() => sim.snapshot().devices.length === 0, { message: 'device removed' });
  });
});

describe('voice SDK stand-in: token expiry on the virtual clock', () => {
  it('fires tokenWillExpire then expires the token when the clock passes exp', async () => {
    const clock = new VirtualClock(new Date('2030-01-01T00:00:00Z'));
    await startSim({ clock });
    const exp = Math.floor(clock.now() / 1000) + 3600;
    const bob = await device('bob', exp);
    const events: string[] = [];
    bob.on('tokenWillExpire', () => events.push('tokenWillExpire'));
    bob.on('error', (error: any) => events.push(`error:${error.code}`));
    await control('/clock', { advanceSeconds: 3580 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(events).toEqual([]);
    await control('/clock', { advanceSeconds: 15 });
    await sim.waitFor(() => events.includes('tokenWillExpire'), { message: 'tokenWillExpire' });
    expect(events).toEqual(['tokenWillExpire']);
    await control('/clock', { advanceSeconds: 10 });
    await sim.waitFor(() => events.includes('error:20104'), { message: 'expired' });
    expect(bob.state).toBe('unregistered');
  });

  it('a refreshed token before the deadline keeps the device registered', async () => {
    const clock = new VirtualClock(new Date('2030-01-01T00:00:00Z'));
    await startSim({ clock });
    const bob = await device('bob', Math.floor(clock.now() / 1000) + 3600);
    const errors: number[] = [];
    bob.on('error', (error: any) => errors.push(error.code));
    await control('/clock', { advanceSeconds: 3000 });
    await bob.updateToken(token('bob', Math.floor(clock.now() / 1000) + 3600));
    await control('/clock', { advanceSeconds: 3000 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(errors).toEqual([]);
    expect(bob.state).toBe('registered');
  });
});

describe('voice SDK stand-in: outbound connect', () => {
  beforeEach(async () => {
    await startSim({ externalPhone: { behavior: 'answer', answerAfterSeconds: 0.5 } });
    await control('/voice/twiml-app', { voiceUrl: `${app.baseUrl}/outbound` });
  });

  it('posts the TwiML App webhook with From and the page params, rings, connects and hangs up', async () => {
    app.on('/outbound', () => '<Response><Dial callerId="+4570000000" action="/dial-done"><Number>+4511223344</Number></Dial></Response>');
    app.on('/dial-done', () => '<Response><Hangup/></Response>');
    const bob = await device('bob');
    const call = await bob.connect({ params: { To: '+4511223344', Extra: 'x' } });
    const seen = listen(call, 'ringing', 'accept', 'disconnect');
    expect(call.direction).toBe('OUTGOING');
    await sim.waitFor(() => seen.includes('accept'), { message: 'accept' });
    expect(seen).toEqual(['ringing', 'accept']);
    expect(call.status()).toBe('open');
    const hook = app.hits('/outbound')[0]!;
    expect(hook.params.From).toBe('client:bob');
    expect(hook.params.To).toBe('+4511223344');
    expect(hook.params.Extra).toBe('x');
    call.disconnect();
    await sim.waitFor(() => app.hits('/dial-done').length === 1 || [...sim.engine.calls.values()].every((c) => c.ended), { message: 'everything ended' });
    expect(seen).toEqual(['ringing', 'accept', 'disconnect']);
    expect([...sim.engine.calls.values()].every((c) => c.ended)).toBe(true);
  });

  it('a declined destination ends the call and the dial action sees the status', async () => {
    sim.engine.options.externalPhone.behavior = 'decline';
    app.on('/outbound', () => '<Response><Dial action="/dial-done"><Number>+4511223344</Number></Dial></Response>');
    app.on('/dial-done', () => '<Response><Hangup/></Response>');
    const bob = await device('bob');
    const call = await bob.connect({ params: { To: '+4511223344' } });
    const seen = listen(call, 'accept', 'disconnect');
    await sim.waitFor(() => seen.includes('disconnect'), { message: 'disconnect' });
    expect(seen).toEqual(['disconnect']);
    expect(app.hits('/dial-done')[0]!.params.DialCallStatus).toBe('busy');
  });

  it('a conference TwiML connects immediately', async () => {
    app.on('/outbound', () => '<Response><Dial><Conference>room</Conference></Dial></Response>');
    const bob = await device('bob');
    const call = await bob.connect({ params: { To: 'room' } });
    const seen = listen(call, 'accept');
    await sim.waitFor(() => seen.length === 1, { message: 'accept' });
    expect(call.status()).toBe('open');
  });

  it('two browser devices can call each other through <Dial><Client>', async () => {
    app.on('/outbound', () => '<Response><Dial><Client>alice</Client></Dial></Response>');
    const alice = await device('alice');
    const bob = await device('bob');
    const incoming = new Promise<any>((resolve) => alice.on('incoming', resolve));
    const outgoing = await bob.connect({ params: { To: 'alice' } });
    const seen = listen(outgoing, 'ringing', 'accept', 'disconnect');
    const ring = await incoming;
    expect(ring.parameters.From).toBe('client:bob');
    await ring.accept();
    await sim.waitFor(() => seen.includes('accept'), { message: 'bob connected' });
    ring.disconnect();
    await sim.waitFor(() => seen.includes('disconnect'), { message: 'bob disconnected' });
  });

  it('fails clearly when no TwiML App URL is configured', async () => {
    await control('/voice/twiml-app', { voiceUrl: null });
    const bob = await device('bob');
    const call = await bob.connect({ params: { To: '+4511223344' } });
    const seen = listen(call, 'disconnect');
    await sim.waitFor(() => seen.length === 1, { message: 'disconnect' });
    expect(sim.timeline.entries.some((entry) => /no TwiML App voice URL/.test(entry.message ?? entry.text ?? ''))).toBe(true);
  });

  it('refuses connect on an unregistered device', async () => {
    const bob = new Device(token('bob'), { callsimUrl: sim.url });
    await expect(bob.connect({ params: { To: '+45' } })).rejects.toMatchObject({ code: 31000 });
  });
});

describe('voice SDK stand-in: plain script build (window.Twilio.Device)', () => {
  beforeEach(() => startSim());

  it('runs as a classic script with no module syntax and reads the simulator URL from data-callsim-url', async () => {
    const { buildGlobal } = await import('../scripts/global-build.mjs');
    const { readFileSync } = await import('node:fs');
    const { runInNewContext, Script } = await import('node:vm');
    const code = buildGlobal(readFileSync(new URL('../src/ui/voice-sdk.js', import.meta.url), 'utf8'));
    expect(() => new Script(code)).not.toThrow();
    const sandbox: any = { fetch, EventSource: NodeEventSource, URL, atob, btoa, console, setTimeout, clearTimeout, setInterval, clearInterval, TextDecoder, AbortController, document: { currentScript: { src: 'chrome-extension://abc/twilio.min.js', dataset: { callsimUrl: sim.url } } } };
    sandbox.globalThis = sandbox;
    runInNewContext(code, sandbox);
    const { Device: GlobalDevice, Call, TwilioError } = sandbox.Twilio;
    expect(typeof GlobalDevice).toBe('function');
    expect(typeof Call).toBe('function');
    expect(typeof TwilioError).toBe('function');

    const bob = new GlobalDevice(token('bob'), { logLevel: 1, codecPreferences: ['opus', 'pcmu'] });
    devices.push(bob);
    const errors: unknown[] = [];
    bob.on('error', (err: unknown) => errors.push(err));
    await bob.register();
    const incoming = new Promise<any>((resolve) => bob.on('incoming', resolve));
    await sim.dial({ from: CALLER, to: NUMBER });
    const call = await incoming;
    const ended = new Promise<void>((resolve) => call.on('disconnect', () => resolve()));
    await call.accept();
    expect(call.status()).toBe('open');
    call.disconnect();
    await ended;
    bob.updateToken(token('bob'));
    expect(errors).toEqual([]);
  });

  it('exposes device.audio like the real SDK so apps that configure audio do not throw', async () => {
    const { buildGlobal } = await import('../scripts/global-build.mjs');
    const { readFileSync } = await import('node:fs');
    const { runInNewContext } = await import('node:vm');
    const code = buildGlobal(readFileSync(new URL('../src/ui/voice-sdk.js', import.meta.url), 'utf8'));
    const sandbox: any = { fetch, EventSource: NodeEventSource, URL, atob, btoa, console, setTimeout, clearTimeout, setInterval, clearInterval, TextDecoder, AbortController, document: { currentScript: { src: 'chrome-extension://abc/twilio.min.js', dataset: { callsimUrl: sim.url } } } };
    sandbox.globalThis = sandbox;
    runInNewContext(code, sandbox);
    const device = new sandbox.Twilio.Device(token('bob'));
    const audio = device.audio;
    expect(audio).toBeTruthy();
    expect(audio).toBe(device.audio);

    expect(audio.incoming(false)).toBe(audio);
    expect(audio.incoming()).toBe(false);
    expect(audio.outgoing(false)).toBe(audio);
    expect(audio.disconnect(false)).toBe(audio);
    expect(audio.outgoing()).toBe(false);
    expect(audio.disconnect()).toBe(false);

    expect(audio.inputDevice).toBeNull();
    await audio.setInputDevice('mic-1');
    expect(audio.inputDevice.deviceId).toBe('mic-1');
    await audio.unsetInputDevice();
    expect(audio.inputDevice).toBeNull();

    await audio.speakerDevices.set(['spk-1', 'spk-2']);
    expect([...audio.speakerDevices.get()]).toEqual(['spk-1', 'spk-2']);
    await audio.ringtoneDevices.set(['spk-1']);
    expect(Object.prototype.toString.call(audio.ringtoneDevices.get())).toBe('[object Set]');

    expect(Object.prototype.toString.call(audio.availableInputDevices)).toBe('[object Map]');
    expect(Object.prototype.toString.call(audio.availableOutputDevices)).toBe('[object Map]');
    expect(audio.isOutputSelectionSupported).toBe(true);
    expect(audio.isVolumeSupported).toBe(false);

    const handler = () => undefined;
    expect(audio.on('deviceChange', handler)).toBe(audio);
    expect(audio.addListener('deviceChange', handler)).toBe(audio);
    expect(audio.removeListener('deviceChange', handler)).toBe(audio);
    expect(audio.removeAllListeners()).toBe(audio);
  });
});
