import type { Clock } from '@callsim/core';
export type Behavior = 'answer' | 'decline' | 'ignore' | 'random';
export type SecondsSpec = number | [number, number];

export interface PhoneSettings {
  name?: string;
  behavior?: Behavior;
  answerAfterSeconds?: SecondsSpec;
  declineAfterSeconds?: SecondsSpec;
  talkSeconds?: SecondsSpec | null;
}

export interface UrlRewrite {
  from: string;
  to: string;
}

export interface TwilioSimOptions {
  accountSid?: string;
  authToken?: string;
  callSidPrefix?: string;
  clock?: Clock;
  port?: number;
  host?: string;
  allowedOrigins?: string[];
  strict?: boolean;
  timeScale?: number;
  urlRewrites?: UrlRewrite[];
  declineStatus?: 'busy' | 'no-answer' | 'failed';
  emitEndForUnstartedConference?: boolean;
  delays?: {
    restResponseGapMs?: number;
    ringingAfterMs?: number;
    sayMs?: number;
    playMs?: number;
    recordSeconds?: number;
  };
  externalPhone?: PhoneSettings;
  randomWeights?: Record<string, number>;
  transcription?: { events?: boolean; callerSpeaks?: boolean; text?: string; confidence?: number; live?: boolean; interimResults?: number; contentIntervalSeconds?: number; lines?: string[]; language?: string };
  recording?: { urlHost?: 'sim' | 'twilio'; completedDelaySeconds?: number; outcome?: 'completed' | 'absent' | 'failed'; mediaKind?: 'tone' | 'silence'; failureErrorCode?: number; mediaReadyDelaySeconds?: number };
  proxy?: { port: number; host?: string; caDir?: string; intercept?: string[] };
  voice?: { enforceTokenExpiry?: boolean; tokenWillExpireSeconds?: number; outboundVoiceUrl?: string | null };
}

export interface ResolvedOptions {
  accountSid: string;
  authToken: string;
  callSidPrefix: string;
  port: number;
  host: string;
  allowedOrigins: string[];
  strict: boolean;
  timeScale: number;
  urlRewrites: UrlRewrite[];
  declineStatus: 'busy' | 'no-answer' | 'failed';
  emitEndForUnstartedConference: boolean;
  delays: { restResponseGapMs: number; ringingAfterMs: number; sayMs: number; playMs: number; recordSeconds: number };
  externalPhone: PhoneSettings;
  randomWeights: Record<string, number>;
  transcription: { events: boolean; callerSpeaks: boolean; text: string; confidence: number; live: boolean; interimResults: number; contentIntervalSeconds: number; lines: string[]; language: string };
  recording: { urlHost: 'sim' | 'twilio'; completedDelaySeconds: number; outcome: 'completed' | 'absent' | 'failed'; mediaKind: 'tone' | 'silence'; failureErrorCode: number; mediaReadyDelaySeconds: number };
  voice: { enforceTokenExpiry: boolean; tokenWillExpireSeconds: number; outboundVoiceUrl: string | null };
}

export function resolveOptions(options: TwilioSimOptions = {}): ResolvedOptions {
  return {
    accountSid: options.accountSid ?? 'AC00000000000000000000000000000000',
    authToken: options.authToken ?? 'callsim_auth_token',
    callSidPrefix: options.callSidPrefix ?? 'CA',
    port: options.port ?? 0,
    host: options.host ?? '127.0.0.1',
    allowedOrigins: options.allowedOrigins ?? [],
    strict: options.strict ?? false,
    timeScale: options.timeScale ?? 1,
    urlRewrites: options.urlRewrites ?? [],
    declineStatus: options.declineStatus ?? 'busy',
    emitEndForUnstartedConference: options.emitEndForUnstartedConference ?? false,
    delays: {
      restResponseGapMs: options.delays?.restResponseGapMs ?? 60,
      ringingAfterMs: options.delays?.ringingAfterMs ?? 400,
      sayMs: options.delays?.sayMs ?? 300,
      playMs: options.delays?.playMs ?? 300,
      recordSeconds: options.delays?.recordSeconds ?? 2,
    },
    externalPhone: options.externalPhone ?? { behavior: 'answer', answerAfterSeconds: 2 },
    randomWeights: options.randomWeights ?? { answer: 50, decline: 25, ignore: 25 },
    transcription: {
      events: options.transcription?.events ?? true,
      callerSpeaks: options.transcription?.callerSpeaks ?? true,
      text: options.transcription?.text ?? 'hello this is a simulated voicemail',
      confidence: options.transcription?.confidence ?? 0.92,
      live: options.transcription?.live ?? false,
      interimResults: options.transcription?.interimResults ?? 1,
      contentIntervalSeconds: options.transcription?.contentIntervalSeconds ?? 2,
      lines: options.transcription?.lines ?? ['hello, this is the caller', 'thanks for taking my call'],
      language: options.transcription?.language ?? 'en-US',
    },
    recording: {
      urlHost: options.recording?.urlHost ?? 'sim',
      completedDelaySeconds: options.recording?.completedDelaySeconds ?? 1,
      outcome: options.recording?.outcome ?? 'completed',
      mediaKind: options.recording?.mediaKind ?? 'tone',
      failureErrorCode: options.recording?.failureErrorCode ?? 53000,
      mediaReadyDelaySeconds: options.recording?.mediaReadyDelaySeconds ?? 0,
    },
    voice: { enforceTokenExpiry: options.voice?.enforceTokenExpiry ?? true, tokenWillExpireSeconds: options.voice?.tokenWillExpireSeconds ?? 10, outboundVoiceUrl: options.voice?.outboundVoiceUrl ?? null },
  };
}
