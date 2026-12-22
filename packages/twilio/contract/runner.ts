import type { Receiver } from './receiver.js';
import type { Ctx, Scenario } from './scenarios.js';
import type { Target } from './targets.js';
import type { TraceEntry } from './trace.js';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function runScenario(target: Target, scenario: Scenario, receiver: Receiver, numbers: { A: string; B: string }): Promise<TraceEntry[]> {
  const room = `contract-${receiver.runId}-${scenario.name}`;
  const url = (endpoint: string) => `${target.base}/c/${receiver.runId}/${target.name}/${scenario.name}/${endpoint}`;
  const map = scenario.twiml({ url, room });
  const callee = scenario.callee === 'busy' ? '<Response><Reject reason="busy"/></Response>' : '<Response><Say>Contract test</Say><Pause length="45"/></Response>';
  const state = receiver.open(target.name, scenario.name, { numbers, room, twiml: (endpoint) => (endpoint === 'inbound' ? callee : (map[endpoint] ?? null)) });
  await target.prepare(scenario);
  const ctx: Ctx = {
    api: target.api,
    A: numbers.A,
    B: numbers.B,
    room,
    url,
    trace: state.trace,
    sleep,
    record: (stream, event, params) => receiver.record(state, stream, event, params),
    has: (stream, event, count = 1) => state.trace.filter((entry) => entry.stream === stream && entry.event === event).length >= count,
    until: async (predicate, ms, what) => {
      const deadline = Date.now() + ms;
      while (!predicate()) {
        if (Date.now() > deadline) throw new Error(`${target.name}/${scenario.name}: timed out waiting for ${what}; trace so far: ${state.trace.map((e) => `${e.stream}:${e.event}@${e.t}`).join(' ')}`);
        await sleep(100);
      }
    },
  };
  try {
    await scenario.run(ctx);
    if (scenario.recording) {
      const done = state.raw.find((entry) => entry.stream === 'recording' && entry.params.RecordingStatus === 'completed');
      if (done) {
        let media = { status: 0, contentType: '' };
        const deadline = Date.now() + 60_000;
        while (Date.now() < deadline) {
          media = await target.api.fetchMedia(done.params.RecordingUrl as string);
          if (media.status === 200) break;
          await sleep(2000);
        }
        ctx.record('media', 'GET', { status: String(media.status), contentType: media.contentType });
        target.api.adoptRecording(done.params.RecordingSid as string);
        await target.api.deleteRecording(done.params.RecordingSid as string);
      }
    }
    await sleep(1500);
    return state.trace;
  } finally {
    await target.api.cleanupCalls();
    receiver.close(target.name, scenario.name);
  }
}
