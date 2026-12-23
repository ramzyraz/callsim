export interface Spec {
  supported: readonly string[];
  known: readonly string[];
}

export type Level = 'ok' | 'known' | 'unknown';

export function classify(spec: Spec | undefined, name: string): Level {
  if (!spec) return 'ok';
  if (spec.supported.includes(name)) return 'ok';
  return spec.known.includes(name) ? 'known' : 'unknown';
}

const recordingAttrs = ['recordingStatusCallback', 'recordingStatusCallbackEvent', 'recordingStatusCallbackMethod'];

export const TWIML_ATTRS: Record<string, Spec> = {
  Say: { supported: [], known: ['voice', 'language', 'loop'] },
  Play: { supported: ['loop'], known: ['digits'] },
  Pause: { supported: ['length'], known: [] },
  Hangup: { supported: [], known: [] },
  Reject: { supported: ['reason'], known: [] },
  Redirect: { supported: ['method'], known: [] },
  Dial: {
    supported: ['action', 'method', 'callerId', 'timeout', 'record', 'recordingTrack', ...recordingAttrs],
    known: ['answerOnBridge', 'hangupOnStar', 'timeLimit', 'ringTone', 'trim', 'sequential', 'referUrl', 'referMethod', 'events', 'amdStatusCallback', 'amdStatusCallbackMethod'],
  },
  Conference: {
    supported: ['statusCallback', 'statusCallbackEvent', 'endConferenceOnExit', 'startConferenceOnEnter', 'waitUrl', 'record', 'recordingTrack', ...recordingAttrs],
    known: ['muted', 'beep', 'maxParticipants', 'trim', 'statusCallbackMethod', 'waitMethod', 'coach', 'region', 'jitterBufferSize', 'participantLabel', 'eventCallbackUrl'],
  },
  Number: { supported: [], known: ['url', 'method', 'statusCallback', 'statusCallbackEvent', 'statusCallbackMethod', 'sendDigits', 'byoc', 'amdStatusCallback', 'amdStatusCallbackMethod'] },
  Client: { supported: [], known: ['url', 'method', 'statusCallback', 'statusCallbackEvent', 'statusCallbackMethod'] },
  Gather: {
    supported: ['action', 'method', 'timeout', 'numDigits', 'finishOnKey'],
    known: ['input', 'speechTimeout', 'language', 'hints', 'speechModel', 'enhanced', 'partialResultCallback', 'partialResultCallbackMethod', 'profanityFilter', 'actionOnEmptyResult', 'bargeIn', 'debug', 'speechEndThreshold'],
  },
  Record: { supported: ['action', 'method', 'maxLength', ...recordingAttrs], known: ['timeout', 'finishOnKey', 'playBeep', 'trim', 'transcribe', 'transcribeCallback'] },
  Start: { supported: [], known: [] },
  Stop: { supported: [], known: [] },
  Transcription: {
    supported: ['statusCallbackUrl', 'name', 'languageCode', 'track', 'partialResults'],
    known: ['statusCallbackMethod', 'inboundTrackLabel', 'outboundTrackLabel', 'transcriptionEngine', 'speechModel', 'profanityFilter', 'enableAutomaticPunctuation', 'hints', 'intelligenceService'],
  },
};

export const TWIML_CHILDREN: Record<string, Spec> = {
  Response: {
    supported: ['Say', 'Play', 'Pause', 'Hangup', 'Reject', 'Redirect', 'Dial', 'Gather', 'Record', 'Start', 'Stop'],
    known: ['Connect', 'Enqueue', 'Leave', 'Pay', 'Refer', 'Sms', 'Message', 'Prompt'],
  },
  Dial: { supported: ['Conference', 'Number', 'Client'], known: ['Sip', 'Queue', 'Application'] },
  Gather: { supported: ['Say', 'Play', 'Pause'], known: [] },
  Start: { supported: ['Transcription'], known: ['Stream', 'Recording', 'Siprec'] },
  Stop: { supported: ['Transcription'], known: ['Stream', 'Recording', 'Siprec'] },
};

export const REST_PARAMS: Record<string, Spec> = {
  'Calls.create': {
    supported: ['To', 'From', 'Url', 'Twiml', 'Method', 'Timeout', 'StatusCallback', 'StatusCallbackEvent', 'StatusCallbackMethod'],
    known: ['ApplicationSid', 'FallbackUrl', 'FallbackMethod', 'SendDigits', 'Record', 'RecordingChannels', 'RecordingStatusCallback', 'RecordingStatusCallbackMethod', 'RecordingStatusCallbackEvent', 'MachineDetection', 'MachineDetectionTimeout', 'AsyncAmd', 'AsyncAmdStatusCallback', 'CallerId', 'Trim', 'SipAuthUsername', 'SipAuthPassword', 'CallToken', 'Byoc', 'CallReason', 'TimeLimit', 'ConferenceRecord', 'ConferenceTrim', 'ConferenceStatusCallback'],
  },
  'Calls.update': { supported: ['Status', 'Url', 'Method', 'Twiml'], known: ['FallbackUrl', 'FallbackMethod', 'StatusCallback', 'StatusCallbackMethod'] },
  'Calls.Recordings.create': {
    supported: ['RecordingStatusCallback', 'RecordingStatusCallbackEvent', 'RecordingStatusCallbackMethod', 'RecordingChannels', 'RecordingTrack'],
    known: ['Trim'],
  },
  'Recordings.update': { supported: ['Status'], known: ['PauseBehavior'] },
  'Conferences.update': { supported: ['Status'], known: ['AnnounceUrl', 'AnnounceMethod'] },
  'Participants.update': {
    supported: ['EndConferenceOnExit', 'Hold', 'HoldUrl', 'HoldMethod'],
    known: ['Muted', 'Coaching', 'CallSidToCoach', 'AnnounceUrl', 'AnnounceMethod', 'WaitUrl', 'WaitMethod', 'BeepOnExit'],
  },
  'IncomingPhoneNumbers.update': {
    supported: ['VoiceUrl', 'VoiceMethod', 'SmsUrl'],
    known: ['StatusCallback', 'StatusCallbackMethod', 'VoiceFallbackUrl', 'VoiceFallbackMethod', 'SmsMethod', 'SmsFallbackUrl', 'SmsFallbackMethod', 'VoiceApplicationSid', 'SmsApplicationSid', 'TrunkSid', 'FriendlyName', 'VoiceCallerIdLookup', 'EmergencyStatus', 'EmergencyAddressSid', 'AccountSid', 'BundleSid', 'AddressSid', 'IdentitySid'],
  },
};

export function describeLevel(level: Exclude<Level, 'ok'>): string {
  return level === 'known' ? 'is valid Twilio but not simulated by callsim' : 'is not a recognised Twilio name (misspelled?)';
}
