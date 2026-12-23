import type { TwimlNode } from './twiml.js';

export type CallStatus = 'queued' | 'initiated' | 'ringing' | 'in-progress' | 'completed' | 'busy' | 'no-answer' | 'failed' | 'canceled';
export type CallKind = 'pstn-inbound' | 'pstn-leg' | 'client-leg' | 'client-outbound';
export type RingDecision = { action: 'answer' } | { action: 'decline' } | { action: 'timeout' } | { action: 'ended' };

export interface StatusCallback {
  url: string;
  events: string[];
  method: string;
}

export interface HeardItem {
  kind: 'say' | 'play' | 'record';
  text: string;
  at: number;
}

export interface Participant {
  call: Call;
  conf: Conference;
  endOnExit: boolean;
  startOnEnter: boolean;
  waitUrl: string | null;
  hold: boolean;
  muted: boolean;
  holdUrl: string | null;
  waiting: boolean;
  joinedAt: number;
  left: boolean;
  done: Promise<void>;
  release: () => void;
}

export interface Conference {
  sid: string;
  name: string;
  status: 'init' | 'in-progress' | 'completed';
  started: boolean;
  participants: Map<string, Participant>;
  seq: number;
  cb: { url: string; events: string[] } | null;
  created: number;
}

export interface GatherState {
  buffer: string;
  numDigits: number | null;
  finishOnKey: string;
  prompting: boolean;
  resolve: (value: string | null) => void;
}

export interface Call {
  sid: string;
  status: CallStatus;
  direction: 'inbound' | 'outbound-api' | 'outbound-dial';
  kind: CallKind;
  from: string;
  to: string;
  url: string | null;
  twiml: string | null;
  method: string;
  statusCallback: StatusCallback | null;
  timeoutSec: number;
  customParams: Record<string, string>;
  created: number;
  startTime: number | null;
  endTime: number | null;
  ended: boolean;
  execToken: number;
  waiters: Set<() => void>;
  participant: Participant | null;
  ringResolve: ((decision: RingDecision) => void) | null;
  ringTimer: unknown;
  gather: GatherState | null;
  heard: HeardItem[];
  seq: number;
  timers: Set<unknown>;
  transcription?: { url: string; name?: string; language: string; track: string; partial: boolean; sid: string; seq: number; live: boolean; active: boolean; timer: unknown; lineIndex: number };
}

export interface Party {
  onRing(call: Call): Promise<RingDecision>;
  onAnswered(call: Call): void;
  onCallEnded?(call: Call): void;
  reset?(): void;
}

export type { TwimlNode };
