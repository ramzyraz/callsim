import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTwilioSim, type TwilioSim } from '../src/index.js';
import { FakeApp, restPost } from './app.js';

let sim: TwilioSim;
let app: FakeApp;
const NUMBER = '+15550000100';
const CALLER = '+15550009001';
const rest = (path: string, form: Record<string, string | string[]>) => restPost(sim.url, sim.accountSid, sim.authToken, path, form);
const auth = () => ({ authorization: 'Basic ' + Buffer.from(`${sim.accountSid}:${sim.authToken}`).toString('base64') });
const api = (path: string, init: RequestInit = {}) => fetch(`${sim.url}/2010-04-01/Accounts/${sim.accountSid}${path}`, { ...init, headers: { ...auth(), ...(init.headers ?? {}) } });

async function start(extra: Record<string, unknown> = {}) {
  sim = await createTwilioSim({ timeScale: 0.05, delays: { restResponseGapMs: 5, ringingAfterMs: 10, sayMs: 10, playMs: 10, recordSeconds: 1 }, recording: { completedDelaySeconds: 0.5 }, externalPhone: { behavior: 'answer', answerAfterSeconds: 0.2 }, ...extra });
  sim.configureNumber(NUMBER, { voiceUrl: `${app.baseUrl}/voice` });
}

beforeEach(async () => {
  app = new FakeApp();
  await app.start();
});

afterEach(async () => {
  await sim.stop();
  await app.stop();
});

const done = (path: string, count = 1) => sim.waitFor(() => app.hits(path).length >= count, { message: `${path} x${count}` });

describe('<Record> recordings', () => {
  beforeEach(() => start());

  it('sends a completed callback whose RecordingUrl points at callsim, and serves wav, mp3 and metadata', async () => {
    app.on('/voice', () => `<Response><Record maxLength="10" recordingStatusCallback="${app.baseUrl}/rec"/></Response>`);
    await sim.dial({ from: CALLER, to: NUMBER });
    await done('/rec');
    const params = app.hits('/rec')[0]!.params;
    expect(params.RecordingStatus).toBe('completed');
    expect(params.RecordingSource).toBe('RecordVerb');
    expect(params.RecordingChannels).toBe('1');
    expect(params.RecordingUrl.startsWith(sim.url)).toBe(true);
    expect(Number(params.RecordingDuration)).toBeGreaterThanOrEqual(1);
    const wav = Buffer.from(await (await api(`/Recordings/${params.RecordingSid}`)).arrayBuffer());
    expect(wav.subarray(0, 4).toString()).toBe('RIFF');
    const mp3Response = await api(`/Recordings/${params.RecordingSid}.mp3`);
    expect(mp3Response.headers.get('content-type')).toBe('audio/mpeg');
    expect(new Uint8Array(await mp3Response.arrayBuffer())[0]).toBe(0xff);
    const meta = await (await api(`/Recordings/${params.RecordingSid}.json`)).json();
    expect(meta).toMatchObject({ sid: params.RecordingSid, status: 'completed', source: 'RecordVerb', call_sid: params.CallSid });
  });

  it('media requires the account credentials', async () => {
    app.on('/voice', () => `<Response><Record recordingStatusCallback="${app.baseUrl}/rec"/></Response>`);
    await sim.dial({ from: CALLER, to: NUMBER });
    await done('/rec');
    const response = await fetch(app.hits('/rec')[0]!.params.RecordingUrl);
    expect(response.status).toBe(401);
  });

  it('urlHost twilio keeps the real api.twilio.com host', async () => {
    sim.engine.options.recording.urlHost = 'twilio';
    app.on('/voice', () => `<Response><Record recordingStatusCallback="${app.baseUrl}/rec"/></Response>`);
    await sim.dial({ from: CALLER, to: NUMBER });
    await done('/rec');
    expect(app.hits('/rec')[0]!.params.RecordingUrl.startsWith('https://api.twilio.com/')).toBe(true);
  });

  it('voicemail transcription text and confidence are configurable', async () => {
    sim.engine.options.transcription.text = 'please call me back about the job';
    sim.engine.options.transcription.confidence = 0.5;
    app.on('/voice', () => `<Response><Start><Transcription statusCallbackUrl="${app.baseUrl}/tx"/></Start><Record maxLength="5"/></Response>`);
    await sim.dial({ from: CALLER, to: NUMBER });
    await done('/tx', 2);
    const content = app.hits('/tx').find((request) => request.params.TranscriptionEvent === 'transcription-content')!;
    expect(JSON.parse(content.params.TranscriptionData)).toEqual({ transcript: 'please call me back about the job', confidence: 0.5 });
  });
});

describe('call and conference recordings', () => {
  beforeEach(() => start());

  it('<Dial record="record-from-answer-dual"> records the bridged leg with in-progress then completed', async () => {
    app.on('/voice', () => `<Response><Dial record="record-from-answer-dual" recordingStatusCallback="${app.baseUrl}/rec" recordingStatusCallbackEvent="in-progress completed"><Number>+4511223344</Number></Dial></Response>`);
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await done('/rec');
    expect(app.hits('/rec')[0]!.params.RecordingStatus).toBe('in-progress');
    expect(app.hits('/rec')[0]!.params.CallSid).toBe(caller.sid);
    await caller.hangup();
    await done('/rec', 2);
    const completed = app.hits('/rec')[1]!.params;
    expect(completed).toMatchObject({ RecordingStatus: 'completed', RecordingChannels: '2', RecordingSource: 'DialVerb', RecordingTrack: 'both' });
  });

  it('<Conference record="record-from-start"> records until the conference ends and lists under the conference', async () => {
    app.on('/voice', () => `<Response><Dial><Conference record="record-from-start" recordingStatusCallback="${app.baseUrl}/rec" endConferenceOnExit="true">room</Conference></Dial></Response>`);
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => caller.status === 'in-progress' && sim.engine.recordings.items.size === 1, { message: 'recording started' });
    await caller.hangup();
    await done('/rec');
    const params = app.hits('/rec')[0]!.params;
    expect(params).toMatchObject({ RecordingStatus: 'completed', RecordingSource: 'Conference' });
    expect(params.ConferenceSid).toMatch(/^CF/);
    const list = await (await api(`/Conferences/${params.ConferenceSid}/Recordings.json`)).json();
    expect(list.recordings.map((r: any) => r.sid)).toEqual([params.RecordingSid]);
  });

  it('REST: start on a live call, pause, stop, list by call, delete', async () => {
    app.on('/voice', () => `<Response><Dial><Conference>room</Conference></Dial></Response>`);
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => caller.status === 'in-progress', { message: 'connected' });
    const created = await rest(`/Calls/${caller.sid}/Recordings.json`, { RecordingStatusCallback: `${app.baseUrl}/rec`, RecordingChannels: 'dual', RecordingTrack: 'inbound' });
    expect(created.status).toBe(201);
    const body = await created.json();
    expect(body).toMatchObject({ status: 'in-progress', channels: 2, source: 'StartCallRecordingAPI', call_sid: caller.sid });
    const paused = await (await rest(`/Calls/${caller.sid}/Recordings/${body.sid}.json`, { Status: 'paused' })).json();
    expect(paused.status).toBe('paused');
    await rest(`/Calls/${caller.sid}/Recordings/${body.sid}.json`, { Status: 'stopped' });
    await done('/rec');
    expect(app.hits('/rec')[0]!.params).toMatchObject({ RecordingStatus: 'completed', RecordingTrack: 'inbound', RecordingSource: 'StartCallRecordingAPI' });
    const list = await (await api(`/Calls/${caller.sid}/Recordings.json`)).json();
    expect(list.recordings).toHaveLength(1);
    expect((await api(`/Recordings/${body.sid}.json`, { method: 'DELETE' })).status).toBe(204);
    expect((await api(`/Recordings/${body.sid}.json`)).status).toBe(404);
  });

  it('a call that ends finishes its recording on its own', async () => {
    app.on('/voice', () => `<Response><Dial><Conference>room</Conference></Dial></Response>`);
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => caller.status === 'in-progress', { message: 'connected' });
    await rest(`/Calls/${caller.sid}/Recordings.json`, { RecordingStatusCallback: `${app.baseUrl}/rec` });
    await caller.hangup();
    await done('/rec');
    expect(app.hits('/rec')[0]!.params.RecordingStatus).toBe('completed');
  });
});

describe('recording timing and failures', () => {
  const voicemail = () => app.on('/voice', () => `<Response><Record maxLength="10" recordingStatusCallback="${app.baseUrl}/rec" recordingStatusCallbackEvent="completed absent"/></Response>`);

  it('absent and failed outcomes report their status (failed carries ErrorCode)', async () => {
    await start({ recording: { completedDelaySeconds: 0, outcome: 'absent' } });
    voicemail();
    await sim.dial({ from: CALLER, to: NUMBER });
    await done('/rec');
    expect(app.hits('/rec')[0]!.params).toMatchObject({ RecordingStatus: 'absent', RecordingDuration: '0' });
    sim.engine.options.recording.outcome = 'failed';
    await sim.dial({ from: CALLER, to: NUMBER });
    await done('/rec', 2);
    expect(app.hits('/rec')[1]!.params).toMatchObject({ RecordingStatus: 'failed', ErrorCode: '53000' });
  });

  it('delays the completed callback after a recording stops', async () => {
    await start({ timeScale: 0.05, recording: { completedDelaySeconds: 10 } });
    app.on('/voice', () => `<Response><Dial><Conference>room</Conference></Dial></Response>`);
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => caller.status === 'in-progress', { message: 'connected' });
    await rest(`/Calls/${caller.sid}/Recordings.json`, { RecordingStatusCallback: `${app.baseUrl}/rec` });
    const stoppedAt = Date.now();
    await caller.hangup();
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(app.hits('/rec')).toHaveLength(0);
    await done('/rec');
    expect(Date.now() - stoppedAt).toBeGreaterThanOrEqual(400);
  });

  it('callback faults: drop (never arrives), duplicate (twice) and 500', async () => {
    await start({ recording: { completedDelaySeconds: 0 } });
    voicemail();
    const drop = sim.injectFault({ match: { label: 'recording-status' }, action: { type: 'drop' }, times: 1 });
    await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => drop.hits === 1, { message: 'dropped' });
    expect(app.hits('/rec')).toHaveLength(0);
    sim.injectFault({ match: { label: 'recording-status:completed' }, action: { type: 'duplicate' }, times: 1 });
    await sim.dial({ from: CALLER, to: NUMBER });
    await done('/rec', 2);
    expect(app.hits('/rec')[0]!.params.RecordingSid).toBe(app.hits('/rec')[1]!.params.RecordingSid);
    const failing = sim.injectFault({ match: { label: 'recording-status' }, action: { type: 'status', status: 500 }, times: 1 });
    await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => failing.hits === 1, { message: '500 injected' });
  });
});

describe('live transcription', () => {
  const live = () => app.on('/voice', () => `<Response><Start><Transcription statusCallbackUrl="${app.baseUrl}/tx" name="agent-call" languageCode="en-US"/></Start><Dial><Conference>room</Conference></Dial></Response>`);

  it('sends started, content lines on alternating tracks, then stopped when the call ends', async () => {
    await start({ transcription: { live: true, contentIntervalSeconds: 1, lines: ['hello there', 'hi, how are you'] } });
    live();
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await done('/tx', 3);
    await caller.hangup();
    await sim.waitFor(() => app.hits('/tx').some((r) => r.params.TranscriptionEvent === 'transcription-stopped'), { message: 'stopped' });
    const events = app.hits('/tx').map((r) => r.params);
    expect(events[0]).toMatchObject({ TranscriptionEvent: 'transcription-started', LanguageCode: 'en-US', TranscriptionName: 'agent-call' });
    const content = events.filter((e) => e.TranscriptionEvent === 'transcription-content');
    expect(content.slice(0, 2).map((e) => e.Track)).toEqual(['inbound_track', 'outbound_track']);
    expect(JSON.parse(content[0]!.TranscriptionData).transcript).toBe('hello there');
    expect(content[0]!.Final).toBe('true');
    expect(events.map((e) => Number(e.SequenceId))).toEqual(events.map((_, index) => index + 1));
  });

  it('live transcription is off by default', async () => {
    await start();
    live();
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => caller.status === 'in-progress', { message: 'connected' });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(app.hits('/tx')).toHaveLength(0);
  });

  it('transcription callbacks take faults too', async () => {
    await start({ transcription: { live: true, contentIntervalSeconds: 1 } });
    live();
    const rule = sim.injectFault({ match: { label: 'transcription:content' }, action: { type: 'drop' }, times: 2 });
    await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => rule.hits === 2, { message: 'two content callbacks dropped' });
    expect(app.hits('/tx').some((r) => r.params.TranscriptionEvent === 'transcription-content')).toBe(false);
  });
});

describe('app-facing edge cases', () => {
  it('the completed callback can arrive before the media is downloadable', async () => {
    await start({ recording: { completedDelaySeconds: 0, mediaReadyDelaySeconds: 20 } });
    app.on('/voice', () => `<Response><Record maxLength="5" recordingStatusCallback="${app.baseUrl}/rec"/></Response>`);
    await sim.dial({ from: CALLER, to: NUMBER });
    await done('/rec');
    const sid = app.hits('/rec')[0]!.params.RecordingSid;
    expect((await api(`/Recordings/${sid}.mp3`)).status).toBe(404);
    await sim.waitFor(async () => (await api(`/Recordings/${sid}.mp3`)).status === 200, { message: 'media ready', timeoutMs: 5000 });
  });

  it('interim results grow before each final line, during a <Record> leg', async () => {
    await start({ transcription: { live: true, contentIntervalSeconds: 1, lines: ['one two three four'], interimResults: 2 } });
    app.on('/voice', () => `<Response><Start><Transcription statusCallbackUrl="${app.baseUrl}/tx" partialResults="true"/></Start><Record maxLength="30" recordingStatusCallback="${app.baseUrl}/rec"/></Response>`);
    await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => app.hits('/tx').filter((r) => r.params.TranscriptionEvent === 'transcription-content').length >= 3, { message: 'two interim + final' });
    const content = app.hits('/tx').filter((r) => r.params.TranscriptionEvent === 'transcription-content').slice(0, 3);
    expect(content.map((r) => r.params.Final)).toEqual(['false', 'false', 'true']);
    const words = content.map((r) => JSON.parse(r.params.TranscriptionData).transcript.split(' ').length);
    expect(words).toEqual([...words].sort((a, b) => a - b));
    expect(words[2]).toBe(4);
  });

  it('a silent caller produces started and stopped but no content', async () => {
    await start({ transcription: { live: true, callerSpeaks: false, contentIntervalSeconds: 1 } });
    app.on('/voice', () => `<Response><Start><Transcription statusCallbackUrl="${app.baseUrl}/tx"/></Start><Record maxLength="30"/></Response>`);
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => app.hits('/tx').length === 1, { message: 'started' });
    await new Promise((resolve) => setTimeout(resolve, 200));
    await rest(`/Calls/${caller.sid}.json`, { Status: 'completed' });
    await sim.waitFor(() => app.hits('/tx').some((r) => r.params.TranscriptionEvent === 'transcription-stopped'), { message: 'stopped' });
    expect(app.hits('/tx').some((r) => r.params.TranscriptionEvent === 'transcription-content')).toBe(false);
  });
});
