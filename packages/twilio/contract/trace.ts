export interface TraceEntry {
  t: number;
  stream: string;
  event: string;
  params: Record<string, string>;
}

export interface Divergence {
  scenario: string;
  stream: string;
  kind: 'sequence' | 'missing-key' | 'extra-key' | 'value';
  event?: string;
  key?: string;
  detail: string;
}

export interface KnownDivergence {
  scenario: string;
  stream: string;
  kind: Divergence['kind'];
  event?: string;
  key?: string;
  reason: string;
}

export const UNORDERED_STREAMS = new Set(['conference']);

export const ENUM_KEYS = new Set(['Coaching', 'EndConferenceOnExit', 'StartConferenceOnEnter', 'Hold', 'Muted', 'ParticipantCallStatus', 'ReasonParticipantLeft', 'ReasonConferenceEnded', 'Reason', 'ErrorCode', 'SipResponseCode', 'CallStatus', 'Direction', 'StatusCallbackEvent', 'RecordingStatus', 'RecordingSource', 'RecordingChannels', 'RecordingTrack', 'ApiVersion', 'status', 'contentType']);
export const IGNORED_STREAMS = new Set(['inbound']);

const SID = /^(CA|CF|RE|AC|PN|GT|AP|MG)[0-9a-f]{32}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T/;
const RFC = /^[A-Z][a-z]{2}, \d{1,2} [A-Z][a-z]{2} \d{4}/;

export function shape(value: string, numbers: Record<string, string>, room: string): string {
  for (const [role, number] of Object.entries(numbers)) if (value === number) return `<${role}>`;
  if (value === room) return '<room>';
  if (value === '') return '<empty>';
  if (/^[A-Z]{2}$/.test(value)) return '<cc>';
  if (SID.test(value)) return `<${value.slice(0, 2)}sid>`;
  if (ISO.test(value) || RFC.test(value)) return '<time>';
  if (/^https?:\/\//.test(value)) return '<url>';
  if (/^\d+$/.test(value)) return '<int>';
  if (/^\d+\.\d+$/.test(value)) return '<number>';
  return '<text>';
}

export function normalize(params: Record<string, string>, numbers: Record<string, string>, room: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(params)) out[key] = ENUM_KEYS.has(key) ? value.replace(/\b(CA|CF|RE)[0-9a-f]{32}\b/g, '<$1sid>') : shape(value, numbers, room);
  return out;
}

const matches = (known: KnownDivergence, found: Divergence) =>
  known.scenario === found.scenario && known.stream === found.stream && known.kind === found.kind && (known.event === undefined || known.event === found.event) && (known.key === undefined || known.key === found.key);

export function diffTraces(scenario: string, real: TraceEntry[], sim: TraceEntry[]): Divergence[] {
  const out: Divergence[] = [];
  const streams = (trace: TraceEntry[]) => {
    const map = new Map<string, TraceEntry[]>();
    for (const entry of trace) if (!IGNORED_STREAMS.has(entry.stream)) map.set(entry.stream, [...(map.get(entry.stream) ?? []), entry]);
    return map;
  };
  const realStreams = streams(real);
  const simStreams = streams(sim);
  for (const name of new Set([...realStreams.keys(), ...simStreams.keys()])) {
    const order = (list: TraceEntry[]) => (UNORDERED_STREAMS.has(name) ? [...list].sort((x, y) => x.event.localeCompare(y.event) || JSON.stringify(x.params).localeCompare(JSON.stringify(y.params))) : list);
    const a = order(realStreams.get(name) ?? []);
    const b = order(simStreams.get(name) ?? []);
    const seqA = a.map((entry) => entry.event);
    const seqB = b.map((entry) => entry.event);
    if (seqA.join('|') !== seqB.join('|')) out.push({ scenario, stream: name, kind: 'sequence', detail: `real: [${seqA.join(', ')}] sim: [${seqB.join(', ')}]` });
    for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
      const left = a[i]!;
      const right = b[i]!;
      if (left.event !== right.event) continue;
      for (const key of Object.keys(left.params)) {
        if (!(key in right.params)) out.push({ scenario, stream: name, kind: 'missing-key', event: left.event, key, detail: `real sends ${key}=${left.params[key]}, sim does not` });
        else if (left.params[key] !== right.params[key]) out.push({ scenario, stream: name, kind: 'value', event: left.event, key, detail: `real ${left.params[key]} vs sim ${right.params[key]}` });
      }
      for (const key of Object.keys(right.params)) if (!(key in left.params)) out.push({ scenario, stream: name, kind: 'extra-key', event: left.event, key, detail: `sim sends ${key}=${right.params[key]}, real does not` });
    }
  }
  return out;
}

export function splitKnown(found: Divergence[], known: KnownDivergence[]): { failing: Divergence[]; accepted: { divergence: Divergence; reason: string }[] } {
  const failing: Divergence[] = [];
  const accepted: { divergence: Divergence; reason: string }[] = [];
  for (const divergence of found) {
    const hit = known.find((entry) => matches(entry, divergence));
    if (hit) accepted.push({ divergence, reason: hit.reason });
    else failing.push(divergence);
  }
  return { failing, accepted };
}

export function timingGaps(trace: TraceEntry[]): Record<string, number[]> {
  const byStream = new Map<string, TraceEntry[]>();
  for (const entry of trace) if (!IGNORED_STREAMS.has(entry.stream)) byStream.set(entry.stream, [...(byStream.get(entry.stream) ?? []), entry]);
  const gaps: Record<string, number[]> = {};
  for (const [name, list] of byStream) gaps[name] = list.map((entry, index) => (index === 0 ? entry.t : entry.t - list[index - 1]!.t));
  return gaps;
}
