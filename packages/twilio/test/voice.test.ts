import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTwilioSim, validateTwilioSignature, type TwilioSim } from '../src/index.js';
import { FakeApp, restPost } from './app.js';

let sim: TwilioSim;
let app: FakeApp;
const NUMBER = '+15550000100';
const CALLER = '+15550009001';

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

describe('TwiML execution', () => {
  it('speaks, hangs up and reports the call as completed', async () => {
    app.on('/voice', () => '<Response><Say>Hello</Say><Hangup/></Response>');
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => caller.ended, { message: 'call to end' });
    expect(caller.heard).toEqual(['say:Hello']);
    expect(caller.status).toBe('completed');
  });

  it('fails a call to a number with no voice URL', async () => {
    const caller = await sim.dial({ from: CALLER, to: '+15550000999' });
    expect(caller.ended).toBe(true);
    expect(caller.status).toBe('failed');
  });

  it('hangs up when the application errors', async () => {
    app.on('/voice', () => {
      throw new Error('boom');
    });
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => caller.ended);
    expect(caller.status).toBe('completed');
  });

  it('collects Gather digits and posts them to the action URL', async () => {
    app.on('/voice', () => '<Response><Gather numDigits="1" action="/menu" timeout="5"><Say>Press 1</Say></Gather></Response>'.replace('/menu', `${app.baseUrl}/menu`));
    app.on('/menu', (req) => `<Response><Say>You pressed ${req.params.Digits}</Say><Hangup/></Response>`);
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => caller.call.gather, { message: 'gather to start' });
    caller.press('1');
    await sim.waitFor(() => caller.ended);
    expect(caller.heard).toContain('say:You pressed 1');
  });
});

describe('webhooks', () => {
  it('signs every webhook the way Twilio does', async () => {
    app.on('/voice', () => '<Response><Hangup/></Response>');
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => caller.ended);
    const [request] = app.hits('/voice');
    expect(request.signature).toBeTruthy();
    expect(validateTwilioSignature(sim.authToken, request.signature as string, `${app.baseUrl}/voice`, request.params)).toBe(true);
    expect(request.params).toMatchObject({ CallSid: caller.sid, From: CALLER, To: NUMBER, Direction: 'inbound' });
  });

  it('rejects REST requests without valid credentials', async () => {
    const response = await fetch(`${sim.url}/2010-04-01/Accounts/${sim.accountSid}/Calls.json`, { method: 'POST', headers: { authorization: 'Basic bm9wZTpub3Bl' } });
    expect(response.status).toBe(401);
  });
});

describe('ring-all queue flow', () => {
  const ROOM = 'room-1';

  function wireQueueApp() {
    app.on('/voice', async () => {
      for (const identity of ['alice', 'bob']) {
        await rest('/Calls.json', {
          To: `client:${identity}`,
          From: NUMBER,
          Url: `${app.baseUrl}/join`,
          Timeout: '20',
          StatusCallback: `${app.baseUrl}/leg-status`,
          StatusCallbackEvent: ['answered', 'completed'],
        });
      }
      return `<Response><Dial><Conference startConferenceOnEnter="true" endConferenceOnExit="true" statusCallback="${app.baseUrl}/conf" statusCallbackEvent="start end join leave">${ROOM}</Conference></Dial></Response>`;
    });
    app.on('/join', () => `<Response><Dial><Conference endConferenceOnExit="false">${ROOM}</Conference></Dial></Response>`);
    app.on('/leg-status', async (req) => {
      if (req.params.CallStatus === 'in-progress') {
        for (const call of sim.engine.calls.values()) {
          if (call.sid !== req.params.CallSid && call.kind === 'client-leg' && (call.status === 'ringing' || call.status === 'queued')) {
            await rest(`/Calls/${call.sid}.json`, { Status: 'canceled' });
          }
        }
      }
      return '';
    });
  }

  it('connects the first agent to answer and cancels the other ringing leg', async () => {
    wireQueueApp();
    sim.phone('alice', { behavior: 'answer', answerAfterSeconds: 2 });
    sim.phone('bob', { behavior: 'ignore' });
    const caller = await sim.dial({ from: CALLER, to: NUMBER });

    await sim.waitFor(() => sim.engine.conferencesByName.get(ROOM)?.participants.size === 2, { message: 'caller and alice in the conference' });
    const [aliceLeg] = sim.phone('alice').legs();
    const [bobLeg] = sim.phone('bob').legs();
    await sim.waitFor(() => bobLeg.status === 'canceled', { message: 'bob leg canceled' });
    expect(aliceLeg.status).toBe('in-progress');

    sim.phone('alice').hangup();
    await sim.waitFor(() => aliceLeg.ended, { message: 'alice leg to end' });
    expect(caller.ended).toBe(false);
    await sim.waitFor(() => app.hits('/conf').length >= 3, { message: 'first three conference callbacks' });
    const events = app.hits('/conf').map((request) => request.params.StatusCallbackEvent);
    expect(events.slice(0, 3)).toEqual(['conference-start', 'participant-join', 'participant-join']);
  });

  it('ends the conference and the agent leg when the caller hangs up', async () => {
    wireQueueApp();
    sim.phone('alice', { behavior: 'answer', answerAfterSeconds: 2 });
    sim.phone('bob', { behavior: 'ignore' });
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => sim.engine.conferencesByName.get(ROOM)?.participants.size === 2);
    await caller.hangup();
    const [aliceLeg] = sim.phone('alice').legs();
    await sim.waitFor(() => aliceLeg.ended, { message: 'alice leg to end' });
    expect(sim.engine.conferencesByName.get(ROOM)?.status).toBe('completed');
    await sim.waitFor(() => app.hits('/conf').some((request) => request.params.StatusCallbackEvent === 'conference-end'));
  });

  it('times a ringing leg out as no-answer and posts the completed callback', async () => {
    app.on('/voice', async () => {
      await rest('/Calls.json', { To: 'client:bob', From: NUMBER, Url: `${app.baseUrl}/join`, Timeout: '2', StatusCallback: `${app.baseUrl}/leg-status`, StatusCallbackEvent: ['completed'] });
      return `<Response><Dial><Conference>${ROOM}</Conference></Dial></Response>`;
    });
    sim.phone('bob', { behavior: 'ignore' });
    await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => app.hits('/leg-status').length === 1, { message: 'completed callback' });
    expect(app.hits('/leg-status')[0].params).toMatchObject({ CallStatus: 'no-answer', CallbackSource: 'call-progress-events' });
  });

  it('reports a declined leg as busy', async () => {
    app.on('/voice', async () => {
      await rest('/Calls.json', { To: 'client:bob', From: NUMBER, Url: `${app.baseUrl}/join`, StatusCallback: `${app.baseUrl}/leg-status`, StatusCallbackEvent: ['completed'] });
      return `<Response><Dial><Conference>${ROOM}</Conference></Dial></Response>`;
    });
    sim.phone('bob', { behavior: 'decline', declineAfterSeconds: 1 });
    await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => app.hits('/leg-status').length === 1);
    expect(app.hits('/leg-status')[0].params.CallStatus).toBe('busy');
  });

  it('puts a participant on hold and fires the hold URL', async () => {
    app.on('/hold', () => '<Response><Play loop="0">http://example.test/music.mp3</Play></Response>');
    app.on('/voice', () => `<Response><Dial><Conference startConferenceOnEnter="false" waitUrl="${app.baseUrl}/wait" endConferenceOnExit="true">${ROOM}</Conference></Dial></Response>`);
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => sim.engine.conferencesByName.get(ROOM)?.participants.get(caller.sid)?.waiting, { message: 'caller to be waiting' });
    await sim.waitFor(() => app.hits('/wait').length === 1, { message: 'wait URL hit' });
    const conf = sim.engine.conferencesByName.get(ROOM)!;
    await rest(`/Conferences/${conf.sid}/Participants/${caller.sid}.json`, { Hold: 'true', HoldUrl: `${app.baseUrl}/hold` });
    await sim.waitFor(() => app.hits('/hold').length === 1, { message: 'hold URL hit' });
    expect(conf.participants.get(caller.sid)?.hold).toBe(true);
  });
});

describe('options', () => {
  it('uses a custom call SID prefix so simulated calls are recognisable', async () => {
    const custom = await createTwilioSim({ callSidPrefix: 'CAfeed' });
    custom.configureNumber(NUMBER, { voiceUrl: `${app.baseUrl}/voice` });
    app.on('/voice', () => '<Response><Hangup/></Response>');
    const caller = await custom.dial({ from: CALLER, to: NUMBER });
    expect(caller.sid).toMatch(/^CAfeed[0-9a-f]{28}$/);
    await custom.stop();
  });
});
