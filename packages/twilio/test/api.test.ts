import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as root from '../src/index.js';
import { createTwilioSim, SIM_API_VERSION, type TwilioSim } from '../src/index.js';
import { FakeApp } from './app.js';

describe('public API surface', () => {
  it('exports exactly the documented names', () => {
    expect(Object.keys(root).sort()).toEqual([
      'CallerPhone',
      'DeviceHub',
      'ExternalPhone',
      'SIM_API_VERSION',
      'SimPhone',
      'TwilioSim',
      'countryOf',
      'createTwilioSim',
      'decodeToken',
      'defaultCaDir',
      'ensureCa',
      'geoParams',
      'parseTwiml',
      'startProxy',
      'twilioSignature',
      'validateTwilioSignature',
    ]);
  });

  it('has an integer API version', () => {
    expect(Number.isInteger(SIM_API_VERSION)).toBe(true);
    expect(SIM_API_VERSION).toBeGreaterThanOrEqual(1);
  });

  it('does not export the engine', () => {
    expect('Engine' in root).toBe(false);
  });
});

describe('calls and conferences accessors', () => {
  let sim: TwilioSim;
  let app: FakeApp;
  const NUMBER = '+15550000100';
  const CALLER = '+15550009001';
  const ROOM = 'api-room';

  beforeEach(async () => {
    app = new FakeApp();
    await app.start();
    sim = await createTwilioSim({ timeScale: 0.05, delays: { restResponseGapMs: 5, ringingAfterMs: 10, sayMs: 10, playMs: 10 } });
    sim.configureNumber(NUMBER, { voiceUrl: `${app.baseUrl}/voice` });
  });

  afterEach(async () => {
    await sim.stop();
    await app.stop();
  });

  it('starts empty', () => {
    expect(sim.calls()).toEqual([]);
    expect(sim.conferences()).toEqual([]);
    expect(sim.call('CAnope')).toBeNull();
    expect(sim.conference('nope')).toBeNull();
  });

  it('describes a call and the conference it joined', async () => {
    app.on('/voice', () => `<Response><Dial><Conference>${ROOM}</Conference></Dial></Response>`);
    const caller = await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => sim.conference(ROOM)?.participants.length === 1, { message: 'caller in the conference' });

    const call = sim.call(caller.sid);
    expect(call).toMatchObject({ sid: caller.sid, from: CALLER, to: NUMBER, direction: 'inbound', conference: ROOM, ended: false });
    expect(sim.calls().map((c) => c.sid)).toContain(caller.sid);

    const conference = sim.conference(ROOM)!;
    expect(sim.conferences().map((c) => c.name)).toEqual([ROOM]);
    expect(conference.participants[0]).toMatchObject({ callSid: caller.sid, hold: false, left: false });

    await caller.hangup();
    await sim.waitFor(() => sim.conference(ROOM)?.status === 'completed', { message: 'conference to end' });
    expect(sim.call(caller.sid)?.ended).toBe(true);
  });

  it('returns snapshots, not live internals', async () => {
    app.on('/voice', () => `<Response><Dial><Conference>${ROOM}</Conference></Dial></Response>`);
    await sim.dial({ from: CALLER, to: NUMBER });
    await sim.waitFor(() => sim.conference(ROOM)?.participants.length === 1);
    const snapshot = sim.conference(ROOM)!;
    snapshot.participants.length = 0;
    expect(sim.conference(ROOM)!.participants).toHaveLength(1);
  });
});
