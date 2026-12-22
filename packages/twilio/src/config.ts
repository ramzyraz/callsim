import type { ResolvedOptions } from './options.js';

export type FieldType = 'number' | 'boolean' | 'select' | 'text' | 'secret' | 'json' | 'seconds';

export interface FieldSpec {
  path: string;
  label: string;
  group: string;
  type: FieldType;
  help?: string;
  options?: string[];
  min?: number;
  step?: number;
}

export const FIELDS: FieldSpec[] = [
  { path: 'timeScale', group: 'Timing', label: 'Time scale', type: 'number', min: 0, step: 0.05, help: 'Multiplies every simulated wait. 1 = real time, 0.1 = ten times faster, 0 = instant.' },
  { path: 'delays.restResponseGapMs', group: 'Timing', label: 'REST response gap (ms)', type: 'number', min: 0, help: 'Pause between Calls.create returning and the first status callback.' },
  { path: 'delays.ringingAfterMs', group: 'Timing', label: 'Ringing after (ms)', type: 'number', min: 0, help: 'Delay from initiated to ringing for an outbound leg.' },
  { path: 'delays.sayMs', group: 'Timing', label: '<Say> duration (ms)', type: 'number', min: 0 },
  { path: 'delays.playMs', group: 'Timing', label: '<Play> duration (ms)', type: 'number', min: 0, help: 'Ignored for loop="0", which plays until the call is redirected or ends.' },
  { path: 'delays.recordSeconds', group: 'Timing', label: '<Record> length (s)', type: 'number', min: 0, help: 'How long a simulated recording runs (capped by maxLength).' },
  { path: 'declineStatus', group: 'Call behaviour', label: 'Declined leg ends as', type: 'select', options: ['busy', 'no-answer', 'failed'], help: 'Status reported when a phone declines.' },
  { path: 'emitEndForUnstartedConference', group: 'Call behaviour', label: 'conference-end for unstarted rooms', type: 'boolean', help: 'Send conference-end even if the conference never started.' },
  { path: 'externalPhone.behavior', group: 'External phones (PSTN legs)', label: 'Behaviour', type: 'select', options: ['answer', 'decline', 'ignore'], help: 'How legs dialled to plain phone numbers respond.' },
  { path: 'externalPhone.answerAfterSeconds', group: 'External phones (PSTN legs)', label: 'Answer after (s)', type: 'seconds', help: 'A number, or a range like 2-5.' },
  { path: 'recording.urlHost', group: 'Recording', label: 'RecordingUrl points to', type: 'select', options: ['sim', 'twilio'], help: 'sim: callbacks carry a URL served by callsim (media downloadable). twilio: the real api.twilio.com host.' },
  { path: 'recording.completedDelaySeconds', group: 'Recording', label: 'Completed callback delay (s)', type: 'number', min: 0, step: 0.5, help: 'Time between a recording stopping and its completed callback (real Twilio needs a few seconds to process).' },
  { path: 'recording.outcome', group: 'Recording', label: 'Recording outcome', type: 'select', options: ['completed', 'absent', 'failed'], help: 'What every finished recording reports. absent = nothing recorded, failed = processing error.' },
  { path: 'recording.mediaKind', group: 'Recording', label: 'Media content', type: 'select', options: ['tone', 'silence'], help: 'WAV media is a short tone or silence. MP3 is always silent. Both are placeholders, not the real call audio.' },
  { path: 'recording.failureErrorCode', group: 'Recording', label: 'Failure ErrorCode', type: 'number', min: 0, help: 'ErrorCode sent with a failed recording callback (placeholder value, not verified against Twilio).' },
  { path: 'recording.mediaReadyDelaySeconds', group: 'Recording', label: 'Media ready after (s)', type: 'number', min: 0, step: 0.5, help: 'The completed callback arrives first; downloading the media returns 404 until this many seconds later. Tests "callback before media is downloadable".' },
  { path: 'transcription.text', group: 'Record transcription', label: 'Transcript text', type: 'text', help: 'Text delivered in transcription-content for a <Record> voicemail.' },
  { path: 'transcription.confidence', group: 'Record transcription', label: 'Confidence', type: 'number', min: 0, step: 0.01 },
  { path: 'transcription.language', group: 'Record transcription', label: 'Language code', type: 'text' },
  { path: 'transcription.live', group: 'Live transcription', label: 'Emit live transcription', type: 'boolean', help: 'For <Start><Transcription>: send started, content lines while the call is connected, and stopped.' },
  { path: 'transcription.interimResults', group: 'Live transcription', label: 'Interim results per line', type: 'number', min: 0, step: 1, help: 'With partialResults="true", how many growing partial (Final=false) results precede each final line.' },
  { path: 'transcription.contentIntervalSeconds', group: 'Live transcription', label: 'Seconds between lines', type: 'number', min: 0.1, step: 0.5 },
  { path: 'transcription.lines', group: 'Live transcription', label: 'Lines spoken (cycled)', type: 'json', help: 'e.g. ["hello","how can I help?"]. Tracks alternate inbound and outbound.' },
  { path: 'voice.outboundVoiceUrl', group: 'Browser softphone', label: 'TwiML App voice URL', type: 'text', help: 'Where an outbound Device.connect() posts its webhook (your TwiML App Voice URL).' },
  { path: 'voice.enforceTokenExpiry', group: 'Browser softphone', label: 'Enforce token expiry', type: 'boolean', help: 'Expire the device (error 20104) when the token exp passes on the simulator clock.' },
  { path: 'voice.tokenWillExpireSeconds', group: 'Browser softphone', label: 'tokenWillExpire lead (s)', type: 'number', min: 0, help: 'How long before expiry the tokenWillExpire event fires.' },
  { path: 'randomWeights', group: 'Random behaviour', label: 'Weights for "random" phones', type: 'json', help: 'e.g. {"answer":50,"decline":25,"ignore":25}' },
  { path: 'transcription.events', group: 'Record transcription', label: 'Send transcription events', type: 'boolean' },
  { path: 'transcription.callerSpeaks', group: 'Record transcription', label: 'Caller speaks during <Record>', type: 'boolean' },
  { path: 'urlRewrites', group: 'Webhooks', label: 'URL rewrites', type: 'json', help: 'Array of {"from","to"} prefixes. Webhooks are signed with the original URL and delivered to the rewritten one.' },
  { path: 'accountSid', group: 'Credentials', label: 'Account SID', type: 'text', help: 'Used for REST Basic auth and webhook parameters.' },
  { path: 'authToken', group: 'Credentials', label: 'Auth token', type: 'secret', help: 'Used for REST Basic auth and to sign webhooks.' },
  { path: 'callSidPrefix', group: 'Credentials', label: 'Call SID prefix', type: 'text', help: 'Applies to new calls; makes simulated calls recognisable.' },
];

const SELECTS = new Map(FIELDS.filter((f) => f.options).map((f) => [f.path, f.options as string[]]));

export function getPath(target: unknown, dotted: string): unknown {
  return dotted.split('.').reduce<unknown>((node, key) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[key] : undefined), target);
}

function setPath(target: Record<string, any>, dotted: string, value: unknown): void {
  const parts = dotted.split('.');
  let node = target;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (typeof node[parts[i]] !== 'object' || node[parts[i]] === null) node[parts[i]] = {};
    node = node[parts[i]];
  }
  node[parts[parts.length - 1]] = value;
}

export function readValues(options: ResolvedOptions): Record<string, unknown> {
  return Object.fromEntries(FIELDS.map((field) => [field.path, getPath(options, field.path) ?? null]));
}

function validate(field: FieldSpec, value: unknown): string | null {
  switch (field.type) {
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return 'must be a number';
      if (field.min !== undefined && value < field.min) return `must be at least ${field.min}`;
      return null;
    case 'boolean':
      return typeof value === 'boolean' ? null : 'must be true or false';
    case 'select':
      return SELECTS.get(field.path)?.includes(String(value)) ? null : `must be one of ${SELECTS.get(field.path)?.join(', ')}`;
    case 'text':
    case 'secret':
      if (field.path === 'voice.outboundVoiceUrl') return value === null || typeof value === 'string' ? null : 'must be a URL or empty';
      return typeof value === 'string' && value.length > 0 ? null : 'must be a non-empty string';
    case 'seconds':
      if (typeof value === 'number' && value >= 0) return null;
      if (Array.isArray(value) && value.length === 2 && value.every((n) => typeof n === 'number' && n >= 0) && value[0] <= value[1]) return null;
      return 'must be a number or a [min, max] range';
    case 'json':
      if (field.path === 'randomWeights') return value && typeof value === 'object' && !Array.isArray(value) && Object.values(value).every((n) => typeof n === 'number') ? null : 'must be an object of numbers';
      if (field.path === 'transcription.lines') return Array.isArray(value) && value.length > 0 && value.every((line) => typeof line === 'string') ? null : 'must be a non-empty array of strings';
      if (field.path === 'urlRewrites') return Array.isArray(value) && value.every((r) => r && typeof r.from === 'string' && typeof r.to === 'string') ? null : 'must be an array of {from, to}';
      return null;
  }
}

export function applyValues(options: ResolvedOptions, values: Record<string, unknown>): { applied: string[]; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const accepted: [string, unknown][] = [];
  for (const [path, value] of Object.entries(values)) {
    const field = FIELDS.find((f) => f.path === path);
    if (!field) {
      errors[path] = 'unknown setting';
      continue;
    }
    const problem = validate(field, value);
    if (problem) errors[path] = problem;
    else accepted.push([path, value]);
  }
  if (Object.keys(errors).length === 0) for (const [path, value] of accepted) setPath(options as unknown as Record<string, any>, path, path === 'voice.outboundVoiceUrl' && value === '' ? null : value);
  return { applied: Object.keys(errors).length === 0 ? accepted.map(([path]) => path) : [], errors };
}

export function flattenNested(input: Record<string, any>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of FIELDS) {
    const value = getPath(input, field.path);
    if (value !== undefined) out[field.path] = value;
  }
  return out;
}

export function toNested(values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, any> = {};
  for (const [path, value] of Object.entries(values)) setPath(out, path, value);
  return out;
}
