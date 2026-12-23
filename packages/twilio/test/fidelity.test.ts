import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTwilioSim, type TwilioSim } from '../src/index.js';
import { FakeApp, restPost } from './app.js';

const officialValidate: (token: string, signature: string, url: string, params: Record<string, string>) => boolean = createRequire(import.meta.url)('twilio').validateRequest;

let sim: TwilioSim;
let app: FakeApp;
const NUMBER = '+15550000100';
const NUMBER_B = '+15550000101';
const CALLER = '+15550009001';
const CALLER_B = '+15550009002';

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

const rest = (path: string, form: Record<string, string | string[]>) => restPost(sim.url, sim.accountSid, sim.authToken, path, form);

describe('GET webhooks', () => {
  it('are signed over the full URL including the query string, as Twilio does', async () => {
    sim.configureNumber(NUMBER, { voiceUrl: `${app.baseUrl}/voice`, voiceMethod: 'GET' });
    app.on('/voice', () => '<Response><Hangup/></Response>');
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => caller.ended);
    const [hit] = app.hits('/voice');
    expect(hit.url).toContain('CallSid=');
    expect(officialValidate(sim.authToken, hit.signature as string, hit.url, {})).toBe(true);
  });

  it('keeps POST signatures over the URL plus the form parameters', async () => {
    app.on('/voice', () => '<Response><Hangup/></Response>');
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => caller.ended);
    const [hit] = app.hits('/voice');
    expect(officialValidate(sim.authToken, hit.signature as string, hit.url, hit.params)).toBe(true);
  });
});

describe('the current document', () => {
  it('is the redirect target: a Gather without action posts there', async () => {
    let menuHits = 0;
    app.on('/voice', () => '<Response><Redirect>/menu</Redirect></Response>');
    app.on('/menu', () => (++menuHits === 1 ? '<Response><Gather numDigits="1" timeout="5"/></Response>' : '<Response><Hangup/></Response>'));
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => caller.press('1'), { message: 'gather to accept input' });
    await sim.waitFor(() => caller.ended);
    expect(app.hits('/voice')).toHaveLength(1);
    expect(app.hits('/menu')).toHaveLength(2);
    expect(app.hits('/menu')[1].params.Digits).toBe('1');
  });

  it('is the REST redirect target too', async () => {
    let otherHits = 0;
    app.on('/voice', () => '<Response><Pause length="60"/></Response>');
    app.on('/other', () => (++otherHits === 1 ? '<Response><Gather numDigits="1" timeout="5"/></Response>' : '<Response><Hangup/></Response>'));
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => caller.status === 'in-progress');
    await rest(`/Calls/${caller.sid}.json`, { Url: `${app.baseUrl}/other` });
    await sim.waitFor(() => caller.press('2'), { message: 'gather to accept input' });
    await sim.waitFor(() => caller.ended);
    expect(app.hits('/other')).toHaveLength(2);
    expect(app.hits('/voice')).toHaveLength(1);
  });

  it('resolves a relative action against the latest document', async () => {
    app.on('/voice', () => '<Response><Redirect>/dir/menu</Redirect></Response>');
    app.on('/dir/menu', () => '<Response><Gather numDigits="1" action="next" timeout="5"/></Response>');
    app.on('/dir/next', () => '<Response><Hangup/></Response>');
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => caller.press('1'));
    await sim.waitFor(() => caller.ended);
    expect(app.hits('/dir/next')).toHaveLength(1);
  });
});

describe('<Record> without action', () => {
  it('requests the current document when the recording ends', async () => {
    let hits = 0;
    app.on('/voice', () => (++hits === 1 ? '<Response><Record maxLength="1"/></Response>' : '<Response><Say>after</Say><Hangup/></Response>'));
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => caller.ended, { message: 'call to end' });
    expect(app.hits('/voice')).toHaveLength(2);
    expect(app.hits('/voice')[1].params.RecordingSid).toBeTruthy();
    expect(caller.heard).toContain('say:after');
  });
});

describe('conference status callbacks', () => {
  it('come from the first participant to join; later settings are ignored', async () => {
    app.on('/voice', () => `<Response><Dial><Conference statusCallback="${app.baseUrl}/first" statusCallbackEvent="join leave start end">room</Conference></Dial></Response>`);
    app.on('/voice2', () => `<Response><Dial><Conference statusCallback="${app.baseUrl}/second" statusCallbackEvent="join leave">room</Conference></Dial></Response>`);
    sim.configureNumber(NUMBER_B, { voiceUrl: `${app.baseUrl}/voice2` });
    const first = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => sim.conference('room')?.participants.length === 1);
    const second = await sim.dial({ from: CALLER_B, to: NUMBER_B });
    await sim.waitFor(() => sim.conference('room')?.participants.length === 2);
    await second.hangup();
    await first.hangup();
    await sim.waitFor(() => app.hits('/first').some((hit) => hit.params.StatusCallbackEvent === 'conference-end'), { message: 'conference-end' });
    expect(app.hits('/second')).toHaveLength(0);
    const joins = app.hits('/first').filter((hit) => hit.params.StatusCallbackEvent === 'participant-join');
    expect(joins.map((hit) => hit.params.CallSid).sort()).toEqual([first.sid, second.sid].sort());
  });
});

describe('Calls API with inline Twiml', () => {
  it('creates a call that runs the given Twiml', async () => {
    sim.phone('alice', { behavior: 'answer', answerAfterSeconds: 1 });
    const response = await rest('/Calls.json', { To: 'client:alice', From: NUMBER, Twiml: '<Response><Say>inline</Say><Hangup/></Response>' });
    expect(response.status).toBe(201);
    const { sid } = (await response.json()) as { sid: string };
    await sim.waitFor(() => sim.call(sid)?.ended, { message: 'inline call to end' });
    expect(sim.call(sid)?.status).toBe('completed');
    expect(sim.engine.calls.get(sid)?.heard.map((item) => item.text)).toContain('inline');
  });

  it('prefers Url when both Url and Twiml are given', async () => {
    app.on('/call', () => '<Response><Hangup/></Response>');
    sim.phone('alice', { behavior: 'answer', answerAfterSeconds: 1 });
    const response = await rest('/Calls.json', { To: 'client:alice', From: NUMBER, Url: `${app.baseUrl}/call`, Twiml: '<Response><Say>ignored</Say></Response>' });
    const { sid } = (await response.json()) as { sid: string };
    await sim.waitFor(() => sim.call(sid)?.ended);
    expect(app.hits('/call')).toHaveLength(1);
    expect(sim.engine.calls.get(sid)?.heard).toEqual([]);
  });

  it('still rejects a call with neither Url nor Twiml', async () => {
    const response = await rest('/Calls.json', { To: 'client:alice', From: NUMBER });
    expect(response.status).toBe(400);
    expect(((await response.json()) as { code: number }).code).toBe(21205);
  });

  it('replaces the TwiML of an in-progress call', async () => {
    app.on('/voice', () => '<Response><Pause length="60"/></Response>');
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => caller.status === 'in-progress');
    const response = await rest(`/Calls/${caller.sid}.json`, { Twiml: '<Response><Say>bye</Say><Hangup/></Response>' });
    expect(response.status).toBe(200);
    await sim.waitFor(() => caller.ended, { message: 'call to end' });
    expect(caller.heard).toEqual(['say:bye']);
  });

  it('refuses inline Twiml on a call that is not in progress', async () => {
    app.on('/voice', () => '<Response><Hangup/></Response>');
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => caller.ended);
    const response = await rest(`/Calls/${caller.sid}.json`, { Twiml: '<Response><Say>late</Say></Response>' });
    expect(response.status).toBe(400);
  });
});

describe('inline Twiml has no document URL', () => {
  const warned = () => sim.timeline.entries.some((entry) => JSON.stringify(entry).includes('no document URL'));

  const createInline = async (twiml: string) => {
    sim.phone('alice', { behavior: 'answer', answerAfterSeconds: 1 });
    const response = await rest('/Calls.json', { To: 'client:alice', From: NUMBER, Twiml: twiml });
    const { sid } = (await response.json()) as { sid: string };
    await sim.waitFor(() => sim.call(sid)?.status === 'in-progress', { message: 'inline call to be answered' });
    return sid;
  };

  it('ends a call with a warning when a Record has no action', async () => {
    const sid = await createInline('<Response><Record maxLength="1"/></Response>');
    await sim.waitFor(() => sim.call(sid)?.ended, { message: 'call to end' });
    expect(warned()).toBe(true);
  });

  it('ends a call with a warning when a Gather without action gets digits', async () => {
    const sid = await createInline('<Response><Gather numDigits="1" timeout="5"/></Response>');
    await sim.waitFor(() => sim.engine.pressDigits(sim.engine.calls.get(sid)!, '1'), { message: 'gather to accept input' });
    await sim.waitFor(() => sim.call(sid)?.ended, { message: 'call to end' });
    expect(warned()).toBe(true);
  });

  it('does not post to the old document when updated with inline Twiml', async () => {
    app.on('/voice', () => '<Response><Pause length="60"/></Response>');
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => caller.status === 'in-progress');
    await rest(`/Calls/${caller.sid}.json`, { Twiml: '<Response><Gather numDigits="1" timeout="5"/></Response>' });
    await sim.waitFor(() => caller.press('1'), { message: 'gather to accept input' });
    await sim.waitFor(() => caller.ended, { message: 'call to end' });
    expect(app.hits('/voice')).toHaveLength(1);
    expect(warned()).toBe(true);
  });

  it('keeps a Gather with an explicit action working on an inline call', async () => {
    app.on('/next', () => '<Response><Hangup/></Response>');
    const sid = await createInline(`<Response><Gather numDigits="1" timeout="5" action="${app.baseUrl}/next"/></Response>`);
    await sim.waitFor(() => sim.engine.pressDigits(sim.engine.calls.get(sid)!, '1'));
    await sim.waitFor(() => sim.call(sid)?.ended);
    expect(app.hits('/next')[0].params.Digits).toBe('1');
    expect(warned()).toBe(false);
  });
});

describe('reset', () => {
  it('forgets the simulated callers', async () => {
    app.on('/voice', () => '<Response><Pause length="60"/></Response>');
    await sim.dial({ from: CALLER, to: NUMBER });
    expect(sim.snapshot().callers).toHaveLength(1);
    sim.reset();
    expect(sim.snapshot().callers).toHaveLength(0);
    expect(sim.callers.size).toBe(0);
  });
});
