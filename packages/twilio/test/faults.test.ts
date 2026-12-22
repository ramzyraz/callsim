import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTwilioSim, type TwilioSim } from '../src/index.js';
import { FakeApp, restPost } from './app.js';

let sim: TwilioSim;
let app: FakeApp;
const NUMBER = '+15550000100';
const CALLER = '+15550009001';
const rest = (path: string, form: Record<string, string | string[]>) => restPost(sim.url, sim.accountSid, sim.authToken, path, form);

beforeEach(async () => {
  app = new FakeApp();
  await app.start();
  sim = await createTwilioSim({ timeScale: 0.05, delays: { restResponseGapMs: 5, ringingAfterMs: 10, sayMs: 10, playMs: 10, recordSeconds: 1 } });
  sim.configureNumber(NUMBER, { voiceUrl: `${app.baseUrl}/voice` });
});

afterEach(async () => {
  await sim.stop();
  await app.stop();
});

async function legWithCallback(events: string[]) {
  app.on('/voice', async () => {
    await rest('/Calls.json', { To: 'client:bob', From: NUMBER, Url: `${app.baseUrl}/join`, Timeout: '2', StatusCallback: `${app.baseUrl}/leg-status`, StatusCallbackEvent: events });
    return '<Response><Dial><Conference>room</Conference></Dial></Response>';
  });
  app.on('/join', () => '<Response><Dial><Conference>room</Conference></Dial></Response>');
}

describe('failure injection', () => {
  it('a 500 on the voice URL makes the call fail like an application error', async () => {
    app.on('/voice', () => '<Response><Hangup/></Response>');
    const rule = sim.injectFault({ match: { label: 'inbound' }, action: { type: 'status', status: 503 }, times: 1 });
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => caller.ended);
    expect(rule.hits).toBe(1);
    expect(app.hits('/voice')).toHaveLength(0);
    expect(caller.status).toBe('completed');
  });

  it('duplicates a status callback so the app sees it twice', async () => {
    await legWithCallback(['completed']);
    sim.phone('bob', { behavior: 'ignore' });
    sim.injectFault({ match: { label: 'status' }, action: { type: 'duplicate' }, times: 1 });
    await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => app.hits('/leg-status').length === 2, { message: 'duplicate callback' });
    const [first, second] = app.hits('/leg-status');
    expect(second.params.CallSid).toBe(first.params.CallSid);
    expect(second.params.SequenceNumber).toBe(first.params.SequenceNumber);
  });

  it('delays a status callback without losing it', async () => {
    await legWithCallback(['completed']);
    sim.phone('bob', { behavior: 'ignore' });
    sim.injectFault({ match: { label: 'status' }, action: { type: 'delay', ms: 400 }, times: 1 });
    await sim.dial({ from: CALLER, to: NUMBER });
    const started = Date.now();
    await sim.waitFor(() => app.hits('/leg-status').length === 1);
    expect(Date.now() - started).toBeGreaterThanOrEqual(300);
  });

  it('drops a callback entirely and records it on the timeline', async () => {
    await legWithCallback(['completed']);
    sim.phone('bob', { behavior: 'ignore' });
    sim.injectFault({ match: { label: 'status:completed' }, action: { type: 'drop' }, times: 1 });
    await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => sim.timeline.find((entry) => entry.message.includes('DROPPED')), { message: 'dropped webhook on timeline' });
    expect(app.hits('/leg-status')).toHaveLength(0);
  });

  it('honours times and clears rules on reset', async () => {
    const rule = sim.injectFault({ match: { urlIncludes: '/leg-status' }, action: { type: 'status', status: 500 }, times: 2 });
    expect(rule.remaining).toBe(2);
    sim.reset();
    expect(sim.webhooks.faults).toHaveLength(0);
  });
});

describe('control API', () => {
  const control = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${sim.url}/_callsim${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, json: response.status === 204 ? null : await response.json() };
  };

  it('configures numbers and phones, dials, injects faults and reads the timeline over HTTP', async () => {
    app.on('/voice', () => '<Response><Say>Hi</Say><Hangup/></Response>');
    await control('POST', '/numbers', { number: '+15550000555', voiceUrl: `${app.baseUrl}/voice` });
    await control('POST', '/phones/alice', { behavior: 'answer', answerAfterSeconds: 1 });
    const fault = await control('POST', '/faults', { match: { label: 'inbound' }, action: { type: 'delay', ms: 50 }, times: 1 });
    expect(fault.status).toBe(201);
    const dialed = await control('POST', '/dial', { from: CALLER, to: '+15550000555' });
    expect(dialed.status).toBe(201);
    await sim.waitFor(async () => (await control('GET', `/callers/${dialed.json.callSid}`)).json.ended, { message: 'caller ended' });
    const caller = await control('GET', `/callers/${dialed.json.callSid}`);
    expect(caller.json.heard).toEqual(['say:Hi']);
    const timeline = await control('GET', '/timeline');
    expect(timeline.json.entries.some((entry: { type: string }) => entry.type === 'fault')).toBe(true);
    expect((await control('GET', '/snapshot')).json.calls).toHaveLength(1);
    expect((await control('POST', '/reset')).status).toBe(204);
    expect((await control('GET', '/snapshot')).json.calls).toHaveLength(0);
  });

  it('answers 404 for unknown control routes', async () => {
    expect((await control('GET', '/nope')).status).toBe(404);
  });
});

describe('dashboard', () => {
  it('serves the UI page, the embeddable panel script, and CORS headers', async () => {
    const page = await fetch(`${sim.url}/_callsim/ui`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('<callsim-panel');
    const script = await fetch(`${sim.url}/_callsim/ui/panel.js`);
    expect(script.headers.get('content-type')).toContain('javascript');
    expect(await script.text()).toContain("customElements.define('callsim-panel'");
    const preflight = await fetch(`${sim.url}/_callsim/dial`, { method: 'OPTIONS', headers: { origin: 'http://localhost:5173' } });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
  });

  it('streams timeline entries and snapshots over server-sent events', async () => {
    sim.phone('alice', { behavior: 'ignore' });
    app.on('/voice', () => '<Response><Hangup/></Response>');
    const response = await fetch(`${sim.url}/_callsim/events`);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    await sim.dial({ from: CALLER, to: NUMBER });
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && !(buffer.includes('event: entry') && buffer.includes('event: snapshot') && buffer.includes('dials +15550000100'))) {
      const { value } = await reader.read();
      buffer += decoder.decode(value);
    }
    await reader.cancel();
    expect(buffer).toContain('event: snapshot');
    expect(buffer).toContain('dials +15550000100');
    const snapshotLine = buffer.split('\n').find((line, i, lines) => lines[i - 1] === 'event: snapshot' && line.startsWith('data: '))!;
    const snapshot = JSON.parse(snapshotLine.slice(6));
    expect(snapshot.phones[0]).toMatchObject({ identity: 'alice', behavior: 'ignore' });
    expect(snapshot.numbers[0].number).toBe(NUMBER);
  });

  it('removes a single fault by index', async () => {
    const control = (method: string, path: string, body?: unknown) => fetch(`${sim.url}/_callsim${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    await control('POST', '/faults', { action: { type: 'drop' } });
    await control('POST', '/faults', { action: { type: 'duplicate' } });
    expect((await control('DELETE', '/faults/0')).status).toBe(204);
    expect(sim.webhooks.faults).toHaveLength(1);
    expect(sim.webhooks.faults[0].action.type).toBe('duplicate');
  });
});

describe('runtime configuration', () => {
  const post = (path: string, body: unknown) => fetch(`${sim.url}/_callsim${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  it('exposes a schema and current values, and applies valid changes live', async () => {
    const config = await (await fetch(`${sim.url}/_callsim/config`)).json();
    expect(config.fields.length).toBeGreaterThan(10);
    expect(config.values.declineStatus).toBeDefined();
    const response = await post('/config', { values: { declineStatus: 'no-answer', 'delays.sayMs': 5, timeScale: 0.5 } });
    expect(response.status).toBe(200);
    const after = await (await fetch(`${sim.url}/_callsim/config`)).json();
    expect(after.values.declineStatus).toBe('no-answer');
    expect(after.values['delays.sayMs']).toBe(5);
    expect(after.values.timeScale).toBe(0.5);
  });

  it('rejects invalid values and applies nothing', async () => {
    const before = (await (await fetch(`${sim.url}/_callsim/config`)).json()).values;
    const response = await post('/config', { values: { timeScale: -1, declineStatus: 'bogus', nope: 1 } });
    expect(response.status).toBe(400);
    const { errors } = await response.json();
    expect(Object.keys(errors).sort()).toEqual(['declineStatus', 'nope', 'timeScale']);
    const after = (await (await fetch(`${sim.url}/_callsim/config`)).json()).values;
    expect(after).toEqual(before);
  });

  it('round-trips export and import including phones and numbers', async () => {
    sim.phone('zed', { behavior: 'decline', answerAfterSeconds: [1, 2] });
    await post('/config', { values: { declineStatus: 'failed' } });
    const exported = await (await fetch(`${sim.url}/_callsim/config/export`)).json();
    expect(exported.declineStatus).toBe('failed');
    expect(exported.phones.zed.behavior).toBe('decline');
    expect(exported.numbers[NUMBER]).toBeDefined();
    await post('/config', { values: { declineStatus: 'busy' } });
    const imported = await post('/config/import', exported);
    expect(imported.status).toBe(200);
    expect((await (await fetch(`${sim.url}/_callsim/config`)).json()).values.declineStatus).toBe('failed');
  });

  it('deletes phones and numbers', async () => {
    sim.phone('temp', {});
    expect((await fetch(`${sim.url}/_callsim/phones/temp`, { method: 'DELETE' })).status).toBe(204);
    expect(sim.snapshot().phones.find((p: any) => p.identity === 'temp')).toBeUndefined();
    expect((await fetch(`${sim.url}/_callsim/numbers/${encodeURIComponent(NUMBER)}`, { method: 'DELETE' })).status).toBe(204);
    expect(sim.snapshot().numbers).toHaveLength(0);
  });
});

describe('virtual clock', () => {
  it('runs simulator timers only when the clock is advanced and exposes it over the control API', async () => {
    const { VirtualClock } = await import('@callsim/core');
    const virtual = new VirtualClock(Date.UTC(2026, 0, 5, 10, 0, 0));
    const second = await createTwilioSim({ clock: virtual, timeScale: 1, delays: { sayMs: 60000, restResponseGapMs: 0, ringingAfterMs: 0, playMs: 10, recordSeconds: 1 } });
    second.configureNumber(NUMBER, { voiceUrl: `${app.baseUrl}/voice` });
    app.on('/voice', () => '<Response><Say>Long message</Say><Hangup/></Response>');
    const caller = await second.dial({ from: CALLER, to: NUMBER });
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(caller.ended).toBe(false);
    const info = await (await fetch(`${second.url}/_callsim/clock`)).json();
    expect(info.virtual).toBe(true);
    expect(info.iso).toBe('2026-01-05T10:00:00.000Z');
    const advanced = await fetch(`${second.url}/_callsim/clock`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ advanceSeconds: 61 }) });
    expect((await advanced.json()).iso).toBe('2026-01-05T10:01:01.000Z');
    await second.waitFor(() => caller.ended, { message: 'call to end after advancing the clock' });
    await second.stop();
  });

  it('refuses to move a real clock', async () => {
    const response = await fetch(`${sim.url}/_callsim/clock`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ advanceSeconds: 1 }) });
    expect(response.status).toBe(409);
  });
});

describe('compact embedding', () => {
  it('serves the embed demo page and the compact mode lives in the same component script', async () => {
    const page = await fetch(`${sim.url}/_callsim/ui/embed-demo`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('mode="compact"');
    const script = await (await fetch(`${sim.url}/_callsim/ui/panel.js`)).text();
    expect(script).toContain('compactView');
    expect(script).toContain('pillView');
    expect(script).toContain("'floating'");
  });
});
