import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnv } from './env.js';
import { Receiver } from './receiver.js';
import { runScenario } from './runner.js';
import { SCENARIOS } from './scenarios.js';
import { realTarget, simTarget, type Target } from './targets.js';
import { diffTraces, splitKnown, timingGaps, type Divergence, type KnownDivergence, type TraceEntry } from './trace.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const env = loadEnv();
const known: KnownDivergence[] = JSON.parse(readFileSync(path.join(here, 'known-divergences.json'), 'utf8'));
const NUMBERS = env.real ? env.real.numbers : { A: '+15550000001', B: '+15550000002' };

const report: { scenario: string; failing: Divergence[]; accepted: unknown[]; timing: { real: Record<string, number[]>; sim: Record<string, number[]> } }[] = [];
let receiver: Receiver;
let real: Target;
let sim: Target;

if (!env.enabled) console.log(`[contract] skipped: ${env.reason}`);

describe.skipIf(!env.enabled)(`contract: callsim vs ${env.dryRun ? 'callsim (dry run, harness self-check)' : 'real Twilio'}`, () => {
  beforeAll(async () => {
    receiver = new Receiver();
    await receiver.start(env.port);
    sim = await simTarget('sim', receiver.localBase(), [NUMBERS.A, NUMBERS.B]);
    real = env.dryRun ? await simTarget('real', receiver.localBase(), [NUMBERS.A, NUMBERS.B]) : await realTarget({ ...(env.real as NonNullable<typeof env.real>), maxCalls: env.maxCalls }, receiver.runId);
  }, 120_000);

  afterAll(async () => {
    const errors: string[] = [];
    for (const target of [real, sim]) {
      try {
        await target?.teardown();
      } catch (err) {
        errors.push((err as Error).message);
      }
    }
    await receiver?.stop();
    mkdirSync(path.join(here, 'reports'), { recursive: true });
    const file = path.join(here, 'reports', `${new Date().toISOString().replace(/[:.]/g, '-')}${env.dryRun ? '-dry' : ''}.json`);
    writeFileSync(file, JSON.stringify({ dryRun: env.dryRun, report }, null, 2));
    console.log(`[contract] report written to ${file}`);
    for (const entry of report) {
      console.log(`[contract] ${entry.scenario}: ${entry.failing.length} failing, ${entry.accepted.length} known`);
      for (const failure of entry.failing) console.log(`   - ${failure.stream} ${failure.kind}${failure.event ? ` (${failure.event})` : ''}${failure.key ? ` ${failure.key}` : ''}: ${failure.detail}`);
    }
    if (errors.length > 0) throw new Error(errors.join('\n'));
  }, 120_000);

  const only = process.env.CONTRACT_ONLY?.split(',');
  for (const scenario of SCENARIOS.filter((item) => !only || only.includes(item.name))) {
    it(`${scenario.name}: ${scenario.description}`, async () => {
      const realTrace: TraceEntry[] = await runScenario(real, scenario, receiver, NUMBERS);
      const simTrace: TraceEntry[] = await runScenario(sim, scenario, receiver, NUMBERS);
      const { failing, accepted } = splitKnown(diffTraces(scenario.name, realTrace, simTrace), known);
      report.push({ scenario: scenario.name, failing, accepted, timing: { real: timingGaps(realTrace), sim: timingGaps(simTrace) } });
      expect(realTrace.length, 'real side produced no webhooks').toBeGreaterThan(0);
      expect(failing, failing.map((f) => `${f.stream} ${f.kind} ${f.key ?? ''}: ${f.detail}`).join('\n')).toEqual([]);
    }, 300_000);
  }
});
