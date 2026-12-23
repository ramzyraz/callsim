import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTwilioSim, type TwilioSim } from '../src/index.js';
import { FakeApp, restPost } from './app.js';

const NUMBER = '+15550000100';
const CALLER = '+15550009001';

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

const warnings = () => sim.timeline.entries.filter((entry) => entry.type === 'warn').map((entry) => entry.message);
const rest = (path: string, form: Record<string, string | string[]>) => restPost(sim.url, sim.accountSid, sim.authToken, path, form);
const runDoc = async (body: string) => {
  app.on('/voice', () => `<Response>${body}</Response>`);
  const caller = await sim.dial({ from: CALLER, to: NUMBER });
  await sim.waitFor(() => caller.ended, { message: 'call to end' });
  return caller;
};

describe('TwiML diagnostics (default: warn and continue)', () => {
  beforeEach(() => start());

  it('says nothing when every attribute and element is supported', async () => {
    await runDoc('<Say>hi</Say><Pause length="1"/><Gather numDigits="1" timeout="1" finishOnKey="#" action="/g" method="POST"><Say>menu</Say></Gather><Hangup/>');
    expect(warnings()).toEqual([]);
  });

  it('names a known but unsimulated attribute differently from a misspelled one', async () => {
    const caller = await runDoc('<Gather input="speech" inptu="x" timeout="1"/><Hangup/>');
    expect(caller.status).toBe('completed');
    const found = warnings();
    expect(found.find((message) => message.includes('"input"'))).toMatch(/valid Twilio but not simulated/);
    expect(found.find((message) => message.includes('"inptu"'))).toMatch(/not a recognised Twilio name/);
  });

  it('describes an accepted attribute that has no effect on the call flow differently again', async () => {
    const caller = await runDoc('<Say voice="alice" language="da-DK">hi</Say><Hangup/>');
    expect(caller.status).toBe('completed');
    const found = warnings();
    expect(found.find((message) => message.includes('"voice"'))).toMatch(/accepted.*does not change the call flow/);
    expect(found.find((message) => message.includes('"language"'))).toMatch(/does not change the call flow/);
  });

  it('warns once per call and name, not once per use', async () => {
    await runDoc('<Say voice="alice">one</Say><Say voice="alice">two</Say><Say voice="alice">three</Say><Hangup/>');
    expect(warnings().filter((message) => message.includes('"voice"'))).toHaveLength(1);
  });

  it('flags unsupported nouns, nested attributes and verbs', async () => {
    app.on('/ok', () => '<Response><Hangup/></Response>');
    await runDoc('<Dial answerOnBridge="true"><Sip>sip:a@b.example</Sip></Dial>');
    const found = warnings().join('\n');
    expect(found).toContain('<Dial> attribute "answerOnBridge"');
    expect(found).toContain('element "<Sip>"');
  });

  it('flags unsupported conference, number and transcription attributes', async () => {
    app.on('/voice', () => '<Response><Start><Transcription statusCallbackUrl="http://x.example/t" speechModel="m"/></Start><Dial><Conference maxParticipants="5" beep="false">r</Conference></Dial></Response>');
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => warnings().some((message) => message.includes('"beep"')), { message: 'conference warnings' });
    await caller.hangup();
    const found = warnings().join('\n');
    expect(found).toContain('<Transcription> attribute "speechModel"');
    expect(found).toContain('<Conference> attribute "maxParticipants"');
    expect(found).toContain('<Conference> attribute "beep"');
  });

  it('does not warn about the supported conference recording attributes', async () => {
    app.on('/voice', () => `<Response><Dial><Conference record="record-from-start" recordingTrack="both" recordingStatusCallback="${app.baseUrl}/rec" recordingStatusCallbackEvent="completed" endConferenceOnExit="true" statusCallback="${app.baseUrl}/c" statusCallbackEvent="start end" startConferenceOnEnter="true" waitUrl="${app.baseUrl}/wait">r</Conference></Dial></Response>`);
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => sim.conference('r')?.participants.length === 1);
    await caller.hangup();
    expect(warnings()).toEqual([]);
  });

  it('tells a known unsimulated verb from an unknown one', async () => {
    await runDoc('<Enqueue>q</Enqueue><Frobnicate/><Hangup/>');
    const found = warnings();
    expect(found.find((message) => message.includes('<Enqueue>'))).toMatch(/valid Twilio but not simulated/);
    expect(found.find((message) => message.includes('<Frobnicate>'))).toMatch(/not a recognised Twilio name/);
  });

  it('forgets what it warned about on reset', async () => {
    await runDoc('<Say voice="alice">hi</Say><Hangup/>');
    const before = warnings().filter((message) => message.includes('"voice"')).length;
    sim.reset();
    await runDoc('<Say voice="alice">hi</Say><Hangup/>');
    expect(before).toBe(1);
    expect(warnings().filter((message) => message.includes('"voice"'))).toHaveLength(1);
  });
});

describe('REST diagnostics (default: warn and continue)', () => {
  beforeEach(() => start());

  it('warns about unsimulated and unknown Calls.create parameters and still creates the call', async () => {
    sim.phone('alice', { behavior: 'answer', answerAfterSeconds: 1 });
    const response = await rest('/Calls.json', { To: 'client:alice', From: NUMBER, Twiml: '<Response><Hangup/></Response>', MachineDetection: 'Enable', Colour: 'red' });
    expect(response.status).toBe(201);
    const found = warnings();
    expect(found.find((message) => message.includes('"MachineDetection"'))).toMatch(/valid Twilio but not simulated/);
    expect(found.find((message) => message.includes('"Colour"'))).toMatch(/not a recognised Twilio name/);
  });

  it('warns about a phone number StatusCallback that is accepted but never used', async () => {
    const list = (await (await fetch(`${sim.url}/2010-04-01/Accounts/${sim.accountSid}/IncomingPhoneNumbers.json`, { headers: { authorization: `Basic ${Buffer.from(`${sim.accountSid}:${sim.authToken}`).toString('base64')}` } })).json()) as { incoming_phone_numbers: { sid: string }[] };
    const response = await rest(`/IncomingPhoneNumbers/${list.incoming_phone_numbers[0].sid}.json`, { StatusCallback: 'http://x.example/s', VoiceUrl: `${app.baseUrl}/voice` });
    expect(response.status).toBe(200);
    expect(warnings().some((message) => message.includes('IncomingPhoneNumbers.update parameter "StatusCallback"'))).toBe(true);
  });

  it('warns about an unsimulated participant parameter such as Coaching', async () => {
    app.on('/voice', () => '<Response><Dial><Conference>r</Conference></Dial></Response>');
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => sim.conference('r')?.participants.length === 1);
    const confSid = sim.conference('r')!.sid;
    const response = await rest(`/Conferences/${confSid}/Participants/${caller.sid}.json`, { Coaching: 'true' });
    expect(response.status).toBe(200);
    expect(warnings().some((message) => message.includes('Participants.update parameter "Coaching"'))).toBe(true);
  });

  it('does not repeat the same REST warning', async () => {
    sim.phone('alice', { behavior: 'answer', answerAfterSeconds: 1 });
    for (let i = 0; i < 3; i += 1) await rest('/Calls.json', { To: 'client:alice', From: NUMBER, Twiml: '<Response><Hangup/></Response>', Record: 'true' });
    expect(warnings().filter((message) => message.includes('"Record"'))).toHaveLength(1);
  });
});

describe('strict mode', () => {
  beforeEach(() => start({ strict: true }));

  it('rejects an unsupported REST parameter with a clear error naming it', async () => {
    const response = await rest('/Calls.json', { To: 'client:alice', From: NUMBER, Twiml: '<Response><Hangup/></Response>', MachineDetection: 'Enable' });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { message: string };
    expect(body.message).toContain('callsim strict');
    expect(body.message).toContain('MachineDetection');
    expect(sim.calls()).toEqual([]);
  });

  it('accepts supported REST parameters', async () => {
    sim.phone('alice', { behavior: 'answer', answerAfterSeconds: 1 });
    const response = await rest('/Calls.json', { To: 'client:alice', From: NUMBER, Twiml: '<Response><Hangup/></Response>' });
    expect(response.status).toBe(201);
  });

  it('fails a call at the first unsupported TwiML attribute that changes behaviour', async () => {
    const caller = await runDoc('<Say>one</Say><Dial answerOnBridge="true"><Client>a</Client></Dial><Say>never</Say>');
    expect(caller.status).toBe('failed');
    expect(caller.heard).toEqual(['say:one']);
    expect(sim.timeline.entries.some((entry) => entry.type === 'error' && entry.message.includes('strict mode') && entry.message.includes('"answerOnBridge"'))).toBe(true);
  });

  it('does not fail on attributes that have no effect on the call flow, but still names them', async () => {
    const caller = await runDoc('<Say voice="alice" language="da-DK">hi</Say><Record maxLength="1" playBeep="false" trim="trim-silence" action="/done"/>');
    app.on('/done', () => '<Response><Hangup/></Response>');
    await sim.waitFor(() => caller.ended, { message: 'call to end' });
    expect(caller.status).toBe('completed');
    expect(caller.heard.slice(0, 1)).toEqual(['say:hi']);
    expect(warnings().some((message) => message.includes('"language"'))).toBe(true);
    expect(warnings().some((message) => message.includes('"playBeep"'))).toBe(true);
  });

  it('accepts a REST parameter that has no effect on the call flow', async () => {
    sim.phone('alice', { behavior: 'answer', answerAfterSeconds: 1 });
    const response = await rest('/Calls.json', { To: 'client:alice', From: NUMBER, Twiml: '<Response><Hangup/></Response>', Trim: 'trim-silence' });
    expect(response.status).toBe(201);
    expect(warnings().some((message) => message.includes('"Trim"'))).toBe(true);
  });

  it('lets a fully supported document run normally', async () => {
    const caller = await runDoc('<Say>hi</Say><Hangup/>');
    expect(caller.status).toBe('completed');
    expect(caller.heard).toEqual(['say:hi']);
  });
});
