import type { Call, CallKind, CallStatus, Conference, Participant } from './types.js';

export const SIM_API_VERSION = 1;

export interface CallInfo {
  sid: string;
  status: CallStatus;
  direction: 'inbound' | 'outbound-api' | 'outbound-dial';
  kind: CallKind;
  from: string;
  to: string;
  ended: boolean;
  created: number;
  startTime: number | null;
  endTime: number | null;
  conference: string | null;
}

export interface ParticipantInfo {
  callSid: string;
  hold: boolean;
  muted: boolean;
  waiting: boolean;
  endOnExit: boolean;
  startOnEnter: boolean;
  left: boolean;
  joinedAt: number;
}

export interface ConferenceInfo {
  sid: string;
  name: string;
  status: 'init' | 'in-progress' | 'completed';
  created: number;
  participants: ParticipantInfo[];
}

export function callInfo(call: Call): CallInfo {
  return {
    sid: call.sid,
    status: call.status,
    direction: call.direction,
    kind: call.kind,
    from: call.from,
    to: call.to,
    ended: call.ended,
    created: call.created,
    startTime: call.startTime,
    endTime: call.endTime,
    conference: call.participant?.conf.name ?? null,
  };
}

function participantInfo(participant: Participant): ParticipantInfo {
  return {
    callSid: participant.call.sid,
    hold: participant.hold,
    muted: participant.muted,
    waiting: participant.waiting,
    endOnExit: participant.endOnExit,
    startOnEnter: participant.startOnEnter,
    left: participant.left,
    joinedAt: participant.joinedAt,
  };
}

export function conferenceInfo(conference: Conference): ConferenceInfo {
  return {
    sid: conference.sid,
    name: conference.name,
    status: conference.status,
    created: conference.created,
    participants: [...conference.participants.values()].map(participantInfo),
  };
}
