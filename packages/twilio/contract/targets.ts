import { randomBytes } from 'node:crypto';
import twilio from 'twilio';
import RequestClient from 'twilio/lib/base/RequestClient.js';
import { createTwilioSim, type TwilioSim } from '../src/index.js';
import { ContractApi } from './api.js';
import { SafetyGuard, GuardError } from './guard.js';
import type { Scenario } from './scenarios.js';

export interface Target {
  name: 'real' | 'sim';
  api: ContractApi;
  base: string;
  prepare(scenario: Scenario): Promise<void>;
  teardown(): Promise<void>;
}

class SimRequestClient extends RequestClient {
  constructor(private readonly simBase: string) {
    super();
  }
  request(opts: Parameters<RequestClient['request']>[0]) {
    const original = new URL(opts.uri);
    return super.request({ ...opts, uri: `${this.simBase}${original.pathname}${original.search}` });
  }
}

export async function simTarget(name: 'real' | 'sim', receiverBase: string, numbers: string[]): Promise<Target & { sim: TwilioSim }> {
  const sid = 'AC' + randomBytes(16).toString('hex');
  const token = randomBytes(16).toString('hex');
  const sim = await createTwilioSim({ accountSid: sid, authToken: token, timeScale: 1 });
  const guard = new SafetyGuard(numbers, 10, 60);
  const client = twilio(sid, token, { httpClient: new SimRequestClient(sim.url) });
  return {
    name,
    sim,
    api: new ContractApi(client, guard, `${sid}:${token}`),
    base: receiverBase,
    async prepare(scenario) {
      sim.reset();
      sim.engine.options.externalPhone.behavior = scenario.callee === 'busy' ? 'decline' : 'answer';
      sim.engine.options.externalPhone.answerAfterSeconds = 2;
    },
    async teardown() {
      await sim.stop();
    },
  };
}

export interface RealConfig {
  accountSid: string;
  apiKey: string;
  apiSecret: string;
  publicUrl: string;
  numbers: { A: string; B: string };
  maxCalls: number;
}

interface Original {
  sid: string;
  number: string;
  voiceUrl: string;
  voiceMethod: string;
}

export async function realTarget(config: RealConfig, receiverRunId: string): Promise<Target> {
  const guard = new SafetyGuard([config.numbers.A, config.numbers.B], config.maxCalls, 60);
  const client = twilio(config.apiKey, config.apiSecret, { accountSid: config.accountSid });
  const originals: Original[] = [];

  const restore = async () => {
    const problems: string[] = [];
    for (const original of originals) {
      try {
        await client.incomingPhoneNumbers(original.sid).update({ voiceUrl: original.voiceUrl, voiceMethod: original.voiceMethod });
        const back = await client.incomingPhoneNumbers(original.sid).fetch();
        if (back.voiceUrl !== original.voiceUrl) problems.push(`${original.number}: voice URL is "${back.voiceUrl}" but should be "${original.voiceUrl}"`);
      } catch (err) {
        problems.push(`${original.number}: ${(err as Error).message}`);
      }
    }
    originals.length = 0;
    if (problems.length > 0) throw new Error(`COULD NOT RESTORE number settings, fix by hand in the Twilio Console: ${problems.join('; ')}`);
  };

  const onSigint = () => void restore().finally(() => process.exit(130));
  process.once('SIGINT', onSigint);

  for (const number of [config.numbers.A, config.numbers.B]) {
    guard.assertNumber(number);
    const [owned] = await client.incomingPhoneNumbers.list({ phoneNumber: number, limit: 2 });
    if (!owned) throw new GuardError(`${number} is not an incoming number on this account`);
    if (owned.voiceApplicationSid || owned.trunkSid) throw new GuardError(`${number} is attached to a TwiML app or SIP trunk; refusing to use it`);
    if (owned.voiceUrl) throw new GuardError(`${number} already has a voice URL (${owned.voiceUrl}); refusing to overwrite it. Use numbers with a blank voice URL`);
    const since = new Date(Date.now() - 7 * 86_400_000);
    const recent = await client.calls.list({ to: number, startTimeAfter: since, limit: 50 });
    const foreign = recent.filter((call) => !guard.allowed.has(call.from));
    if (foreign.length > 0) throw new GuardError(`${number} received ${foreign.length} call(s) in the last 7 days from numbers outside the allowlist; it looks in use, refusing`);
    originals.push({ sid: owned.sid, number, voiceUrl: owned.voiceUrl ?? '', voiceMethod: owned.voiceMethod ?? 'POST' });
  }

  return {
    name: 'real',
    api: new ContractApi(client, guard, `${config.apiKey}:${config.apiSecret}`),
    base: config.publicUrl.replace(/\/$/, ''),
    async prepare(scenario) {
      const inbound = `${config.publicUrl.replace(/\/$/, '')}/c/${receiverRunId}/real/${scenario.name}/inbound`;
      for (const original of originals) await client.incomingPhoneNumbers(original.sid).update({ voiceUrl: inbound, voiceMethod: 'POST' });
      await new Promise((resolve) => setTimeout(resolve, 4000));
    },
    async teardown() {
      process.off('SIGINT', onSigint);
      await restore();
    },
  };
}
