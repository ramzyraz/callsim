import { describe, expect, it } from 'vitest';
import { loadEnv } from '../contract/env.js';
import { GuardError, SafetyGuard } from '../contract/guard.js';
import { diffTraces, normalize, splitKnown, type TraceEntry } from '../contract/trace.js';

describe('contract tests are opt-in and safe by construction', () => {
  it('does nothing without the opt-in variable', () => {
    expect(loadEnv({}).enabled).toBe(false);
    expect(loadEnv({ TWILIO_ACCOUNT_SID: 'AC' + 'a'.repeat(32) }).reason).toMatch(/CALLSIM_CONTRACT=1/);
  });

  it('refuses incomplete or wrong credentials', () => {
    const base = { CALLSIM_CONTRACT: '1', TWILIO_ACCOUNT_SID: 'AC' + 'a'.repeat(32), TWILIO_API_KEY: 'SK' + 'b'.repeat(32), TWILIO_API_SECRET: 'x', CONTRACT_PUBLIC_URL: 'https://x.ngrok.app', CONTRACT_NUMBER_A: '+4500000001', CONTRACT_NUMBER_B: '+4500000002' };
    expect(loadEnv(base).enabled).toBe(true);
    expect(loadEnv({ ...base, CONTRACT_NUMBER_B: undefined }).reason).toMatch(/CONTRACT_NUMBER_B/);
    expect(loadEnv({ ...base, TWILIO_API_KEY: 'a'.repeat(32) }).reason).toMatch(/API key SID/);
    expect(loadEnv({ ...base, CONTRACT_PUBLIC_URL: 'http://x' }).reason).toMatch(/https/);
    expect(loadEnv({ ...base, CONTRACT_PUBLIC_URL: 'https://https://x.ngrok-free.dev.ngrok-free.app' }).enabled).toBe(false);
    expect(loadEnv({ ...base, CONTRACT_PUBLIC_URL: 'https://x.ngrok-free.dev/' }).enabled).toBe(true);
  });

  it('the guard only allows calls between allowlisted numbers and caps the count', () => {
    const guard = new SafetyGuard(['+4500000001', '+4500000002'], 2, 30);
    expect(() => guard.beforeCall('+4500000001', '+4500000002')).not.toThrow();
    expect(() => guard.beforeCall('+4500000001', '+4599999999')).toThrow(GuardError);
    expect(() => guard.beforeCall('+4599999999', '+4500000002')).toThrow(/allowlist/);
    expect(() => guard.beforeCall('+4500000001', '+4500000001')).toThrow(/itself/);
    expect(() => guard.beforeCall('+4500000002', '+4500000001')).not.toThrow();
    expect(() => guard.beforeCall('+4500000001', '+4500000002')).toThrow(/cap/);
  });

  it('the guard only touches calls and recordings created by this run', () => {
    const guard = new SafetyGuard(['+4500000001', '+4500000002']);
    expect(() => guard.assertOwnCall('CA' + '1'.repeat(32))).toThrow(GuardError);
    expect(() => guard.assertOwnRecording('RE' + '1'.repeat(32))).toThrow(GuardError);
    guard.ownCalls.add('CA' + '1'.repeat(32));
    expect(() => guard.assertOwnCall('CA' + '1'.repeat(32))).not.toThrow();
  });

  it('rejects malformed numbers', () => {
    expect(() => new SafetyGuard(['0045123'])).toThrow(/E.164/);
    expect(() => new SafetyGuard(['+4500000001', '+4500000001'])).toThrow(/duplicate/);
  });
});

describe('trace comparison', () => {
  const numbers = { A: '+4500000001', B: '+4500000002' };
  const entry = (stream: string, event: string, params: Record<string, string>): TraceEntry => ({ t: 0, stream, event, params: normalize(params, numbers, 'room-1') });

  it('normalises numbers, sids and timestamps but keeps enumerated values', () => {
    expect(normalize({ From: '+4500000001', CallSid: 'CA' + 'a'.repeat(32), CallStatus: 'ringing', Timestamp: '2026-01-01T00:00:00Z', Room: 'room-1', Duration: '12' }, numbers, 'room-1')).toEqual({ From: '<A>', CallSid: '<CAsid>', CallStatus: 'ringing', Timestamp: '<time>', Room: '<room>', Duration: '<int>' });
  });

  it('reports sequence, missing key, extra key and enum value differences', () => {
    const real = [entry('status:1', 'initiated', { CallStatus: 'initiated', Called: '+4500000002', Extra: '1' }), entry('status:1', 'ringing', { CallStatus: 'ringing' })];
    const sim = [entry('status:1', 'initiated', { CallStatus: 'initiated', Surplus: '1' })];
    const found = diffTraces('s', real, sim);
    expect(found.map((d) => d.kind).sort()).toEqual(['extra-key', 'missing-key', 'missing-key', 'sequence']);
    expect(diffTraces('s', real, real)).toEqual([]);
    const value = diffTraces('s', [entry('status:1', 'x', { CallStatus: 'busy' })], [entry('status:1', 'x', { CallStatus: 'no-answer' })]);
    expect(value[0]).toMatchObject({ kind: 'value', key: 'CallStatus' });
  });

  it('compares the conference stream without regard to order, other streams strictly', () => {
    const a = [entry('conference', 'participant-join', {}), entry('conference', 'conference-start', {})];
    const b = [entry('conference', 'conference-start', {}), entry('conference', 'participant-join', {})];
    expect(diffTraces('s', a, b)).toEqual([]);
    const c = [entry('status:1', 'initiated', {}), entry('status:1', 'ringing', {})];
    const d = [entry('status:1', 'ringing', {}), entry('status:1', 'initiated', {})];
    expect(diffTraces('s', c, d).map((x) => x.kind)).toEqual(['sequence']);
  });

  it('ignores the inbound stream and lets documented divergences through', () => {
    const real = [entry('inbound', 'x', { A: '1' }), entry('status:1', 'initiated', { CallStatus: 'initiated', Called: '+4500000002' })];
    const sim = [entry('status:1', 'initiated', { CallStatus: 'initiated' })];
    const found = diffTraces('s', real, sim);
    expect(found).toHaveLength(1);
    const { failing, accepted } = splitKnown(found, [{ scenario: 's', stream: 'status:1', kind: 'missing-key', key: 'Called', reason: 'documented' }]);
    expect(failing).toEqual([]);
    expect(accepted[0]?.reason).toBe('documented');
  });
});
