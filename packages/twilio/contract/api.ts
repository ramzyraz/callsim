import type { Twilio } from 'twilio';
import { GuardError, type SafetyGuard } from './guard.js';

export interface CallOptions {
  from: string;
  to: string;
  url: string;
  statusCallback?: string;
  events?: string[];
  timeout?: number;
}

export class ContractApi {
  constructor(
    private readonly client: Twilio,
    private readonly guard: SafetyGuard,
    readonly mediaAuth: string
  ) {}

  async createCall(options: CallOptions): Promise<string> {
    this.guard.beforeCall(options.from, options.to);
    const call = await this.client.calls.create({
      from: options.from,
      to: options.to,
      url: options.url,
      method: 'POST',
      timeout: options.timeout ?? 30,
      timeLimit: this.guard.maxCallSeconds,
      ...(options.statusCallback ? { statusCallback: options.statusCallback, statusCallbackMethod: 'POST', statusCallbackEvent: options.events ?? ['completed'] } : {}),
    });
    this.guard.ownCalls.add(call.sid);
    return call.sid;
  }

  async endCall(sid: string): Promise<void> {
    this.guard.assertOwnCall(sid);
    try {
      await this.client.calls(sid).update({ status: 'completed' });
    } catch (err) {
      if (!/not in.progress|already|21220|20404/i.test((err as Error).message)) throw err;
    }
  }

  async cleanupCalls(): Promise<void> {
    for (const sid of this.guard.ownCalls) {
      try {
        const call = await this.client.calls(sid).fetch();
        if (['queued', 'ringing', 'in-progress'].includes(call.status)) await this.endCall(sid);
      } catch {
        /* best effort */
      }
    }
  }

  adoptRecording(sid: string): void {
    this.guard.ownRecordings.add(sid);
  }

  async deleteRecording(sid: string): Promise<void> {
    this.guard.assertOwnRecording(sid);
    await this.client.recordings(sid).remove();
  }

  async fetchMedia(recordingUrl: string): Promise<{ status: number; contentType: string }> {
    const host = new URL(recordingUrl);
    if (!/(^|\.)twilio\.com$/.test(host.hostname) && !/^(127\.0\.0\.1|localhost)$/.test(host.hostname)) throw new GuardError(`refusing to fetch media from ${host.hostname}`);
    const response = await fetch(`${recordingUrl}.mp3`, { headers: { authorization: `Basic ${Buffer.from(this.mediaAuth).toString('base64')}` } });
    return { status: response.status, contentType: response.headers.get('content-type') ?? '' };
  }

  get raw(): Twilio {
    return this.client;
  }
}
