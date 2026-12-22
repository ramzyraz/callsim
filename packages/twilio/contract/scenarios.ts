import type { ContractApi } from './api.js';
import type { Receiver } from './receiver.js';
import type { TraceEntry } from './trace.js';

export interface Ctx {
  api: ContractApi;
  A: string;
  B: string;
  room: string;
  url: (endpoint: string) => string;
  trace: TraceEntry[];
  has: (stream: string, event: string, count?: number) => boolean;
  until: (predicate: () => boolean, ms: number, what: string) => Promise<void>;
  sleep: (ms: number) => Promise<void>;
  record: (stream: string, event: string, params: Record<string, string>) => void;
}

export interface Scenario {
  name: string;
  description: string;
  callee: 'answer' | 'busy';
  twiml: (ctx: { url: (endpoint: string) => string; room: string }) => Record<string, string>;
  run: (ctx: Ctx) => Promise<void>;
  recording?: boolean;
}

const EVENTS = ['initiated', 'ringing', 'answered', 'completed'];
const pause = (seconds: number) => `<Response><Pause length="${seconds}"/><Hangup/></Response>`;
const conference = (url: (e: string) => string, room: string, attrs: string) => `<Response><Dial><Conference ${attrs}>${room}</Conference></Dial></Response>`;

export const SCENARIOS: Scenario[] = [
  {
    name: 'outbound-answer-completed',
    description: 'A calls B, B answers, the answered leg runs TwiML and hangs up itself',
    callee: 'answer',
    twiml: () => ({ 'leg/1': pause(2) }),
    run: async (c) => {
      await c.api.createCall({ from: c.A, to: c.B, url: c.url('leg/1'), statusCallback: c.url('status/1'), events: EVENTS });
      await c.until(() => c.has('status:1', 'completed'), 60_000, 'completed callback');
    },
  },
  {
    name: 'outbound-busy',
    description: 'B rejects the call with reason busy',
    callee: 'busy',
    twiml: () => ({ 'leg/1': pause(1) }),
    run: async (c) => {
      await c.api.createCall({ from: c.A, to: c.B, url: c.url('leg/1'), statusCallback: c.url('status/1'), events: EVENTS });
      await c.until(() => c.has('status:1', 'busy') || c.has('status:1', 'completed'), 60_000, 'terminal callback');
    },
  },
  {
    name: 'remote-hangup-via-rest',
    description: 'The app ends an in-progress call through the REST API',
    callee: 'answer',
    twiml: () => ({ 'leg/1': '<Response><Pause length="30"/></Response>' }),
    run: async (c) => {
      const sid = await c.api.createCall({ from: c.A, to: c.B, url: c.url('leg/1'), statusCallback: c.url('status/1'), events: EVENTS });
      await c.until(() => c.has('status:1', 'in-progress'), 60_000, 'answered callback');
      await c.sleep(1000);
      await c.api.endCall(sid);
      await c.until(() => c.has('status:1', 'completed'), 60_000, 'completed callback');
    },
  },
  {
    name: 'conference-two-legs',
    description: 'Two legs join one conference; the first leaves with endConferenceOnExit',
    callee: 'answer',
    twiml: ({ url, room }) => ({
      'leg/1': conference(url, room, `statusCallback="${url('conf')}" statusCallbackEvent="start end join leave" endConferenceOnExit="true"`),
      'leg/2': conference(url, room, ''),
    }),
    run: async (c) => {
      const first = await c.api.createCall({ from: c.A, to: c.B, url: c.url('leg/1'), statusCallback: c.url('status/1'), events: EVENTS });
      await c.until(() => c.has('conference', 'participant-join'), 90_000, 'first participant joined');
      const second = await c.api.createCall({ from: c.B, to: c.A, url: c.url('leg/2'), statusCallback: c.url('status/2'), events: EVENTS });
      await c.until(() => c.has('status:2', 'in-progress'), 90_000, 'second leg answered');
      await c.sleep(3000);
      await c.api.endCall(first);
      await c.until(() => c.has('conference', 'conference-end'), 60_000, 'conference-end');
      await c.api.endCall(second);
      await c.until(() => c.has('status:1', 'completed') && c.has('status:2', 'completed'), 60_000, 'both legs completed');
    },
  },
  {
    name: 'conference-recording',
    description: 'Conference with record-from-start: the recording status callback and the media',
    callee: 'answer',
    recording: true,
    twiml: ({ url, room }) => ({
      'leg/1': conference(url, room, `record="record-from-start" recordingStatusCallback="${url('rec')}" recordingStatusCallbackEvent="completed" statusCallback="${url('conf')}" statusCallbackEvent="start end join leave" endConferenceOnExit="true"`),
      'leg/2': conference(url, room, ''),
    }),
    run: async (c) => {
      const first = await c.api.createCall({ from: c.A, to: c.B, url: c.url('leg/1'), statusCallback: c.url('status/1'), events: EVENTS });
      await c.until(() => c.has('conference', 'participant-join'), 90_000, 'first participant joined');
      const second = await c.api.createCall({ from: c.B, to: c.A, url: c.url('leg/2'), statusCallback: c.url('status/2'), events: EVENTS });
      await c.until(() => c.has('status:2', 'in-progress'), 90_000, 'second leg answered');
      await c.sleep(4000);
      await c.api.endCall(first);
      await c.until(() => c.has('conference', 'conference-end'), 60_000, 'conference-end');
      await c.api.endCall(second);
      await c.until(() => c.has('recording', 'completed') || c.has('recording', 'absent') || c.has('recording', 'failed'), 120_000, 'recording status callback');
    },
  },
];
