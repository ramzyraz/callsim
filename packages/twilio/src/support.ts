export interface Spec {
  supported: readonly string[];
  known: readonly string[];
  inert?: readonly string[];
}

export type Level = 'ok' | 'inert' | 'known' | 'unknown';

export function classify(spec: Spec | undefined, name: string): Level {
  if (!spec) return 'ok';
  if (spec.supported.includes(name)) return 'ok';
  if (spec.inert?.includes(name)) return 'inert';
  return spec.known.includes(name) ? 'known' : 'unknown';
}

const recordingAttrs = ['recordingStatusCallback', 'recordingStatusCallbackEvent', 'recordingStatusCallbackMethod'];

export const TWIML_ATTRS: Record<string, Spec> = {
  Say: { supported: [], known: [], inert: ['voice', 'language', 'loop'] },
  Play: { supported: ['loop'], known: [], inert: ['digits'] },
  Pause: { supported: ['length'], known: [] },
  Hangup: { supported: [], known: [] },
  Reject: { supported: ['reason'], known: [] },
  Redirect: { supported: ['method'], known: [] },
  Dial: {
    supported: ['action', 'method', 'callerId', 'timeout', 'record', 'recordingTrack', ...recordingAttrs],
    known: ['answerOnBridge', 'hangupOnStar', 'timeLimit', 'sequential', 'referUrl', 'referMethod', 'events'],
    inert: ['ringTone', 'trim'],
  },
  Conference: {
    supported: ['statusCallback', 'statusCallbackEvent', 'endConferenceOnExit', 'startConferenceOnEnter', 'waitUrl', 'muted', 'record', 'recordingTrack', ...recordingAttrs],
    known: ['maxParticipants', 'statusCallbackMethod', 'waitMethod', 'coach', 'eventCallbackUrl'],
    inert: ['beep', 'trim', 'region', 'jitterBufferSize', 'participantLabel'],
  },
  Number: {
    supported: [],
    known: ['url', 'method', 'statusCallback', 'statusCallbackEvent', 'statusCallbackMethod', 'sendDigits', 'byoc', 'amdStatusCallback', 'amdStatusCallbackMethod', 'machineDetection', 'machineDetectionTimeout', 'machineDetectionSpeechThreshold', 'machineDetectionSpeechEndThreshold', 'machineDetectionSilenceTimeout'],
  },
  Client: { supported: [], known: ['url', 'method', 'statusCallback', 'statusCallbackEvent', 'statusCallbackMethod'] },
  Identity: { supported: [], known: [] },
  Parameter: { supported: ['name', 'value'], known: [] },
  Gather: {
    supported: ['action', 'method', 'timeout', 'numDigits', 'finishOnKey'],
    known: ['input', 'partialResultCallback', 'partialResultCallbackMethod', 'actionOnEmptyResult', 'bargeIn', 'maxSpeechTime'],
    inert: ['language', 'hints', 'speechModel', 'enhanced', 'profanityFilter', 'debug', 'speechTimeout'],
  },
  Record: { supported: ['action', 'method', 'maxLength', ...recordingAttrs], known: ['timeout', 'finishOnKey', 'transcribe', 'transcribeCallback'], inert: ['playBeep', 'trim'] },
  Start: { supported: [], known: ['action', 'method'] },
  Stop: { supported: [], known: [] },
  Transcription: {
    supported: ['statusCallbackUrl', 'name', 'languageCode', 'track', 'partialResults'],
    known: ['statusCallbackMethod'],
    inert: ['inboundTrackLabel', 'outboundTrackLabel', 'transcriptionEngine', 'speechModel', 'profanityFilter', 'enableAutomaticPunctuation', 'hints', 'intelligenceService'],
  },
};

export const TWIML_CHILDREN: Record<string, Spec> = {
  Response: {
    supported: ['Say', 'Play', 'Pause', 'Hangup', 'Reject', 'Redirect', 'Dial', 'Gather', 'Record', 'Start', 'Stop'],
    known: ['Connect', 'Enqueue', 'Leave', 'Pay', 'Refer', 'Sms', 'Message', 'Prompt'],
  },
  Dial: { supported: ['Conference', 'Number', 'Client'], known: ['Sip', 'Queue', 'Application'] },
  Client: { supported: ['Identity', 'Parameter'], known: [] },
  Gather: { supported: ['Say', 'Play', 'Pause'], known: [] },
  Start: { supported: ['Transcription'], known: ['Stream', 'Recording', 'Siprec'] },
  Stop: { supported: ['Transcription'], known: ['Stream', 'Recording', 'Siprec'] },
};

export const REST_PARAMS: Record<string, Spec> = {
  'Calls.create': {
    supported: ['To', 'From', 'Url', 'Twiml', 'Method', 'Timeout', 'StatusCallback', 'StatusCallbackEvent', 'StatusCallbackMethod'],
    known: ['ApplicationSid', 'FallbackUrl', 'FallbackMethod', 'SendDigits', 'Record', 'RecordingChannels', 'RecordingStatusCallback', 'RecordingStatusCallbackMethod', 'RecordingStatusCallbackEvent', 'RecordingTrack', 'MachineDetection', 'MachineDetectionTimeout', 'MachineDetectionSpeechThreshold', 'MachineDetectionSpeechEndThreshold', 'MachineDetectionSilenceTimeout', 'AsyncAmd', 'AsyncAmdStatusCallback', 'AsyncAmdStatusCallbackMethod', 'CallerId', 'SipAuthUsername', 'SipAuthPassword', 'CallToken', 'Byoc', 'TimeLimit', 'ClientNotificationUrl'],
    inert: ['Trim', 'CallReason'],
  },
  'Calls.update': { supported: ['Status', 'Url', 'Method', 'Twiml'], known: ['FallbackUrl', 'FallbackMethod', 'StatusCallback', 'StatusCallbackMethod', 'TimeLimit'] },
  'Calls.Recordings.create': {
    supported: ['RecordingStatusCallback', 'RecordingStatusCallbackEvent', 'RecordingStatusCallbackMethod', 'RecordingChannels', 'RecordingTrack'],
    known: [],
    inert: ['Trim'],
  },
  'Recordings.update': { supported: ['Status'], known: ['PauseBehavior'] },
  'Conferences.update': { supported: ['Status'], known: ['AnnounceUrl', 'AnnounceMethod'] },
  'Participants.update': {
    supported: ['EndConferenceOnExit', 'Hold', 'HoldUrl', 'HoldMethod', 'Muted'],
    known: ['Coaching', 'CallSidToCoach', 'AnnounceUrl', 'AnnounceMethod', 'WaitUrl', 'WaitMethod', 'BeepOnExit'],
  },
  'IncomingPhoneNumbers.update': {
    supported: ['VoiceUrl', 'VoiceMethod', 'SmsUrl'],
    known: ['StatusCallback', 'StatusCallbackMethod', 'VoiceFallbackUrl', 'VoiceFallbackMethod', 'SmsMethod', 'SmsFallbackUrl', 'SmsFallbackMethod', 'VoiceApplicationSid', 'SmsApplicationSid', 'TrunkSid', 'VoiceReceiveMode', 'EmergencyStatus', 'EmergencyAddressSid', 'BundleSid', 'AddressSid', 'IdentitySid'],
    inert: ['FriendlyName', 'VoiceCallerIdLookup', 'ApiVersion', 'AccountSid'],
  },
};

export function describeLevel(level: Exclude<Level, 'ok'>): string {
  if (level === 'inert') return 'is valid Twilio and accepted, but callsim does not simulate it (it does not change the call flow)';
  return level === 'known' ? 'is valid Twilio but not simulated by callsim' : 'is not a recognised Twilio name (misspelled?)';
}
