import { afterEach, beforeEach, expect, it } from 'vitest';
import twilio from 'twilio';
import RequestClient from 'twilio/lib/base/RequestClient.js';
import { createTwilioSim, type TwilioSim } from '../src/index.js';
import { FakeApp } from './app.js';

let sim: TwilioSim;
let app: FakeApp;

class SimRequestClient extends RequestClient {
  constructor(private readonly base: string) {
    super();
  }

  request(opts: Parameters<RequestClient['request']>[0]) {
    const original = new URL(opts.uri);
    return super.request({ ...opts, uri: `${this.base}${original.pathname}${original.search}` });
  }
}

beforeEach(async () => {
  app = new FakeApp();
  await app.start();
  sim = await createTwilioSim({ timeScale: 0.05, delays: { restResponseGapMs: 5, ringingAfterMs: 10, sayMs: 10, playMs: 10, recordSeconds: 1 } });
});

afterEach(async () => {
  await sim.stop();
  await app.stop();
});

it('drives calls and conferences through the official Twilio Node SDK', async () => {
  const client = twilio(sim.accountSid, sim.authToken, { httpClient: new SimRequestClient(sim.url) });
  app.on('/join', () => '<Response><Dial><Conference endConferenceOnExit="true">sdk-room</Conference></Dial></Response>');
  sim.phone('alice', { behavior: 'answer', answerAfterSeconds: 1 });

  const call = await client.calls.create({ to: 'client:alice', from: '+15550000100', url: `${app.baseUrl}/join`, statusCallback: `${app.baseUrl}/status`, statusCallbackEvent: ['answered', 'completed'] });
  expect(call.sid).toMatch(/^CA/);
  expect(call.status).toBe('queued');

  await sim.waitFor(() => sim.engine.conferencesByName.get('sdk-room')?.participants.size === 1, { message: 'alice in conference' });
  const conferences = await client.conferences.list({ friendlyName: 'sdk-room' });
  expect(conferences).toHaveLength(1);
  expect(conferences[0].status).toBe('in-progress');

  await client.conferences(conferences[0].sid).participants(call.sid).update({ hold: true });
  expect(sim.engine.conferencesByName.get('sdk-room')?.participants.get(call.sid)?.hold).toBe(true);

  const updated = await client.calls(call.sid).update({ status: 'completed' });
  expect(updated.sid).toBe(call.sid);
  await sim.waitFor(() => app.hits('/status').some((request) => request.params.CallStatus === 'completed'), { message: 'completed status callback' });
  const fetched = await client.calls(call.sid).fetch();
  expect(fetched.status).toBe('completed');
});

it('maps Twilio REST errors to SDK exceptions', async () => {
  const client = twilio(sim.accountSid, sim.authToken, { httpClient: new SimRequestClient(sim.url) });
  await expect(client.calls('CA00000000000000000000000000000000').fetch()).rejects.toMatchObject({ status: 404, code: 20404 });
});
