import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTwilioSim, type TwilioSim } from '../src/index.js';
import { FakeApp, restPost } from './app.js';

const NUMBER = '+15550000100';
const CALLER = '+15550009001';
const OTHER = '+15550002222';

let sim: TwilioSim;
let app: FakeApp;

const start = async (options: Parameters<typeof createTwilioSim>[0] = {}) => {
  sim = await createTwilioSim({ timeScale: 0.05, delays: { restResponseGapMs: 5, ringingAfterMs: 10, sayMs: 10, playMs: 10, recordSeconds: 1 }, ...options });
  sim.configureNumber(NUMBER, { voiceUrl: `${app.baseUrl}/voice` });
};

beforeEach(async () => {
  app = new FakeApp();
  await app.start();
});

afterEach(async () => {
  await sim?.stop();
  await app.stop();
});

const rest = (path: string, form: Record<string, string | string[]>) => restPost(sim.url, sim.accountSid, sim.authToken, path, form);
const warnings = () => sim.timeline.entries.filter((entry) => entry.type === 'warn').map((entry) => entry.message);

describe('<Dial> targets', () => {
  beforeEach(() => start({ externalPhone: { behavior: 'answer', answerAfterSeconds: 1, talkSeconds: 1 } }));

  it('dials a phone number written as plain text', async () => {
    app.on('/voice', () => `<Response><Dial>${OTHER}</Dial></Response>`);
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    const leg = await sim.waitFor(() => sim.calls().find((call) => call.kind === 'pstn-leg' && call.status === 'in-progress'), { message: 'leg to be answered' });
    expect(leg.to).toBe(OTHER);
    expect(warnings()).toEqual([]);
    await caller.hangup();
  });

  it('labels the legs it creates as outbound-dial', async () => {
    app.on('/voice', () => `<Response><Dial><Number>${OTHER}</Number></Dial></Response>`);
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    const leg = await sim.waitFor(() => sim.calls().find((call) => call.kind === 'pstn-leg'), { message: 'leg to exist' });
    expect(leg.direction).toBe('outbound-dial');
    await caller.hangup();
  });

  it('keeps REST-created calls as outbound-api', async () => {
    sim.phone('alice', { behavior: 'answer', answerAfterSeconds: 1 });
    const response = await rest('/Calls.json', { To: 'client:alice', From: NUMBER, Twiml: '<Response><Pause length="30"/></Response>' });
    const { sid, direction } = (await response.json()) as { sid: string; direction: string };
    expect(direction).toBe('outbound-api');
    expect(sim.call(sid)?.direction).toBe('outbound-api');
  });

  it('rings every noun at once; the first to answer wins and the others are cancelled', async () => {
    app.on('/voice', () => '<Response><Dial action="/done"><Client>a</Client><Client>b</Client><Client>c</Client></Dial></Response>');
    app.on('/done', () => '<Response><Hangup/></Response>');
    sim.phone('a', { behavior: 'ignore' });
    sim.phone('b', { behavior: 'answer', answerAfterSeconds: 2, talkSeconds: 1 });
    sim.phone('c', { behavior: 'ignore' });
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => sim.calls().filter((call) => call.kind === 'client-leg' && call.status === 'ringing').length === 3, { message: 'all three legs ringing at the same time' });
    await sim.waitFor(() => caller.ended, { message: 'call to end' });
    const legs = sim.calls().filter((call) => call.kind === 'client-leg');
    expect(legs).toHaveLength(3);
    expect(legs.map((leg) => leg.to).sort()).toEqual(['client:a', 'client:b', 'client:c']);
    expect(legs.find((leg) => leg.to === 'client:a')?.status).toBe('canceled');
    expect(legs.find((leg) => leg.to === 'client:c')?.status).toBe('canceled');
    expect(legs.find((leg) => leg.to === 'client:b')?.status).toBe('completed');
    const [action] = app.hits('/done');
    expect(action.params.DialCallStatus).toBe('completed');
    expect(action.params.DialCallSid).toBe(legs.find((leg) => leg.to === 'client:b')?.sid);
    expect(Number(action.params.DialCallDuration)).toBeGreaterThanOrEqual(0);
    expect(warnings()).toEqual([]);
  });

  it('reports busy when every noun declines', async () => {
    app.on('/voice', () => '<Response><Dial action="/done"><Client>a</Client><Client>b</Client></Dial></Response>');
    app.on('/done', () => '<Response><Hangup/></Response>');
    sim.phone('a', { behavior: 'decline' });
    sim.phone('b', { behavior: 'decline' });
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => caller.ended, { message: 'call to end' });
    const [action] = app.hits('/done');
    expect(action.params.DialCallStatus).toBe('busy');
    expect(action.params.DialCallDuration).toBeUndefined();
    expect(action.params.DialCallSid).toBeTruthy();
  });

  it('cancels every leg when the caller hangs up while they ring', async () => {
    app.on('/voice', () => '<Response><Dial><Client>a</Client><Client>b</Client></Dial></Response>');
    sim.phone('a', { behavior: 'ignore' });
    sim.phone('b', { behavior: 'ignore' });
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => sim.calls().filter((call) => call.kind === 'client-leg' && call.status === 'ringing').length === 2);
    await caller.hangup();
    await sim.waitFor(() => sim.calls().filter((call) => call.kind === 'client-leg').every((call) => call.ended), { message: 'legs to end' });
    expect(sim.calls().filter((call) => call.kind === 'client-leg').map((call) => call.status)).toEqual(['canceled', 'canceled']);
  });

  it('reports DialCallStatus answered, and no DialCallSid or DialCallDuration, after a conference', async () => {
    app.on('/voice', () => '<Response><Dial action="/done"><Conference endConferenceOnExit="true">room</Conference></Dial></Response>');
    app.on('/done', () => '<Response><Hangup/></Response>');
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => sim.conference('room')?.participants.length === 1);
    await rest(`/Conferences/${sim.conference('room')!.sid}.json`, { Status: 'completed' });
    await sim.waitFor(() => caller.ended, { message: 'call to end' });
    const [action] = app.hits('/done');
    expect(action.params.DialCallStatus).toBe('answered');
    expect(action.params.DialCallSid).toBeUndefined();
    expect(action.params.DialCallDuration).toBeUndefined();
  });
});

describe('<Client> identity and parameters', () => {
  beforeEach(() => start({ externalPhone: { behavior: 'answer', answerAfterSeconds: 1, talkSeconds: 1 } }));

  it('reads the identity from <Identity> and passes <Parameter> values to the device', async () => {
    app.on('/voice', () => '<Response><Dial><Client><Identity>alice</Identity><Parameter name="queue" value="support"/><Parameter name="n" value="2"/></Client></Dial></Response>');
    sim.phone('alice', { behavior: 'ignore' });
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    const leg = await sim.waitFor(() => sim.calls().find((call) => call.kind === 'client-leg'), { message: 'client leg' });
    expect(leg.to).toBe('client:alice');
    expect(sim.engine.calls.get(leg.sid)?.customParams).toEqual({ queue: 'support', n: '2' });
    expect(warnings()).toEqual([]);
    await caller.hangup();
  });

  it('still reads the identity from the element text', async () => {
    app.on('/voice', () => '<Response><Dial><Client>bob</Client></Dial></Response>');
    sim.phone('bob', { behavior: 'ignore' });
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    const leg = await sim.waitFor(() => sim.calls().find((call) => call.kind === 'client-leg'));
    expect(leg.to).toBe('client:bob');
    await caller.hangup();
  });

  it('does not dial, and never answers, a <Client> with no identity', async () => {
    app.on('/voice', () => '<Response><Dial action="/done"><Client><Parameter name="x" value="1"/></Client></Dial></Response>');
    app.on('/done', () => '<Response><Hangup/></Response>');
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => caller.ended, { message: 'call to end' });
    expect(sim.calls().filter((call) => call.kind !== 'pstn-inbound')).toEqual([]);
    const [action] = app.hits('/done');
    expect(action.params.DialCallStatus).toBe('failed');
    expect(action.params.DialCallSid).toBeUndefined();
    expect(warnings().some((message) => message.includes('<Client> has no identity'))).toBe(true);
  });

  it('skips an empty noun and still dials the others', async () => {
    app.on('/voice', () => '<Response><Dial><Client/><Client>carol</Client></Dial></Response>');
    sim.phone('carol', { behavior: 'ignore' });
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    const leg = await sim.waitFor(() => sim.calls().find((call) => call.kind === 'client-leg'));
    expect(leg.to).toBe('client:carol');
    expect(sim.calls().filter((call) => call.kind === 'client-leg')).toHaveLength(1);
    await caller.hangup();
  });
});

describe('<Gather> input during the prompt', () => {
  beforeEach(() => start({ timeScale: 1, delays: { sayMs: 400, playMs: 400, restResponseGapMs: 5, ringingAfterMs: 10, recordSeconds: 1 } }));

  it('accepts a digit pressed while the prompt plays and stops speaking', async () => {
    app.on('/voice', () => '<Response><Gather numDigits="1" action="/g" timeout="5"><Say>one</Say><Say>two</Say></Gather></Response>');
    app.on('/g', () => '<Response><Hangup/></Response>');
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => caller.press('7'), { message: 'gather to accept input' });
    await sim.waitFor(() => caller.ended, { message: 'call to end' });
    expect(app.hits('/g')[0].params.Digits).toBe('7');
    expect(caller.heard).toEqual(['say:one']);
  });

  it('collects digits across the prompt and the wait after it', async () => {
    app.on('/voice', () => '<Response><Gather numDigits="2" action="/g" timeout="5"><Say>menu</Say></Gather></Response>');
    app.on('/g', () => '<Response><Hangup/></Response>');
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => caller.press('4'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    caller.press('2');
    await sim.waitFor(() => caller.ended);
    expect(app.hits('/g')[0].params.Digits).toBe('42');
  });

  it('still waits for input after the prompt finishes', async () => {
    app.on('/voice', () => '<Response><Gather numDigits="1" action="/g" timeout="5"><Say>menu</Say></Gather></Response>');
    app.on('/g', () => '<Response><Hangup/></Response>');
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(caller.heard).toEqual(['say:menu']);
    caller.press('3');
    await sim.waitFor(() => caller.ended);
    expect(app.hits('/g')[0].params.Digits).toBe('3');
  });

  it('leaves no timer behind when the simulator is reset during the prompt', async () => {
    app.on('/voice', () => '<Response><Gather numDigits="1" action="/g" timeout="30"><Say>menu</Say></Gather></Response>');
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    const call = await sim.waitFor(() => sim.engine.calls.get(caller.sid), { message: 'call to exist' });
    await sim.waitFor(() => call.gather, { message: 'gather to start' });
    sim.reset();
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(call.waiters.size).toBe(0);
    expect(call.gather).toBeNull();
  });

  it('falls through when nothing is pressed', async () => {
    app.on('/voice', () => '<Response><Gather numDigits="1" action="/g" timeout="1"><Say>menu</Say></Gather><Say>fallback</Say><Hangup/></Response>');
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => caller.ended, { message: 'call to end', timeoutMs: 8000 });
    expect(caller.heard).toEqual(['say:menu', 'say:fallback']);
    expect(app.hits('/g')).toHaveLength(0);
  });
});

describe('conference hold and mute events', () => {
  beforeEach(() => start());

  const join = async (attrs = '') => {
    app.on('/voice', () => `<Response><Dial><Conference statusCallback="${app.baseUrl}/conf" statusCallbackEvent="join mute hold" ${attrs}>room</Conference></Dial></Response>`);
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => sim.conference('room')?.participants.length === 1);
    return { caller, confSid: sim.conference('room')!.sid };
  };
  const events = () => app.hits('/conf').map((hit) => hit.params.StatusCallbackEvent);

  it('sends participant-hold and participant-unhold with the current flags', async () => {
    const { caller, confSid } = await join();
    await rest(`/Conferences/${confSid}/Participants/${caller.sid}.json`, { Hold: 'true' });
    await sim.waitFor(() => events().includes('participant-hold'));
    await rest(`/Conferences/${confSid}/Participants/${caller.sid}.json`, { Hold: 'false' });
    await sim.waitFor(() => events().includes('participant-unhold'));
    const hold = app.hits('/conf').find((hit) => hit.params.StatusCallbackEvent === 'participant-hold')!;
    expect(hold.params).toMatchObject({ CallSid: caller.sid, Hold: 'true', Muted: 'false' });
    const unhold = app.hits('/conf').find((hit) => hit.params.StatusCallbackEvent === 'participant-unhold')!;
    expect(unhold.params.Hold).toBe('false');
  });

  it('sends participant-mute and participant-unmute and reports Muted', async () => {
    const { caller, confSid } = await join();
    const response = await rest(`/Conferences/${confSid}/Participants/${caller.sid}.json`, { Muted: 'true' });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { muted: boolean }).muted).toBe(true);
    await sim.waitFor(() => events().includes('participant-mute'));
    expect(app.hits('/conf').find((hit) => hit.params.StatusCallbackEvent === 'participant-mute')!.params.Muted).toBe('true');
    expect(sim.conference('room')!.participants[0].muted).toBe(true);
    await rest(`/Conferences/${confSid}/Participants/${caller.sid}.json`, { Muted: 'false' });
    await sim.waitFor(() => events().includes('participant-unmute'));
    expect(warnings()).toEqual([]);
  });

  it('sends nothing when the state does not change', async () => {
    const { caller, confSid } = await join();
    await rest(`/Conferences/${confSid}/Participants/${caller.sid}.json`, { Hold: 'false', Muted: 'false' });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(events().filter((event) => /hold|mute/.test(event))).toEqual([]);
  });

  it('joins muted when the Conference asks for it', async () => {
    await join('muted="true"');
    expect(sim.conference('room')!.participants[0].muted).toBe(true);
    expect(app.hits('/conf').find((hit) => hit.params.StatusCallbackEvent === 'participant-join')!.params.Muted).toBe('true');
  });

  it('does not send hold or mute events that were not subscribed to', async () => {
    app.on('/voice', () => `<Response><Dial><Conference statusCallback="${app.baseUrl}/conf" statusCallbackEvent="join">room</Conference></Dial></Response>`);
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => sim.conference('room')?.participants.length === 1);
    await rest(`/Conferences/${sim.conference('room')!.sid}/Participants/${caller.sid}.json`, { Hold: 'true', Muted: 'true' });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(events()).toEqual(['participant-join']);
  });
});
