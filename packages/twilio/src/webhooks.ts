import type { Timeline } from '@callsim/core';
import { twilioSignature } from './signature.js';
import type { ResolvedOptions } from './options.js';
import type { FaultRule, FaultAction } from './faults.js';

export interface WebhookResult {
  ok: boolean;
  status: number;
  body: string;
  error?: Error;
}

export class Webhooks {
  sent = 0;
  failed = 0;
  faults: FaultRule[] = [];

  constructor(
    private readonly options: ResolvedOptions,
    private readonly timeline: Timeline
  ) {}

  private rewrite(url: string): string {
    for (const { from, to } of this.options.urlRewrites) {
      if (url.startsWith(from)) return to + url.slice(from.length);
    }
    return url;
  }

  private takeFault(url: string, label: string): FaultAction | null {
    for (const rule of this.faults) {
      if (rule.remaining === 0) continue;
      const { label: wantLabel, urlIncludes } = rule.match ?? {};
      if (wantLabel && !(wantLabel instanceof RegExp ? wantLabel.test(label) : label === wantLabel || label.startsWith(`${wantLabel}:`))) continue;
      if (urlIncludes && !url.includes(urlIncludes)) continue;
      if (rule.probability !== undefined && Math.random() > rule.probability) continue;
      if (rule.remaining !== undefined) rule.remaining -= 1;
      rule.hits += 1;
      return rule.action;
    }
    return null;
  }

  async post(url: string, params: Record<string, unknown>, { method = 'POST', label = 'webhook' }: { method?: string; label?: string } = {}): Promise<WebhookResult> {
    const body: Record<string, string> = {};
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null) body[key] = String(value);
    }
    const target = this.rewrite(url);
    const fault = this.takeFault(url, label);
    if (fault) this.timeline.record('fault', `${fault.type} injected on ${label} ${url}`, { fault });
    if (fault?.type === 'delay') await new Promise((resolve) => setTimeout(resolve, fault.ms));
    if (fault?.type === 'drop') {
      this.failed += 1;
      this.timeline.record('webhook', `${label} → DROPPED (injected, no response)`, { url, params: body, status: 0 });
      return { ok: false, status: 0, body: '', error: new Error('injected drop') };
    }
    if (fault?.type === 'status') {
      this.failed += 1;
      this.timeline.record('webhook', `${label} → ${fault.status} (injected)`, { url, params: body, status: fault.status });
      return { ok: false, status: fault.status, body: fault.body ?? '' };
    }
    if (fault?.type === 'duplicate') void this.deliver(url, target, body, label, method);
    return this.deliver(url, target, body, label, method);
  }

  private async deliver(url: string, target: string, body: Record<string, string>, label: string, method: string): Promise<WebhookResult> {
    const isGet = method.toUpperCase() === 'GET';
    const query = new URLSearchParams(body).toString();
    const signature = isGet ? twilioSignature(`${url}${url.includes('?') ? '&' : '?'}${query}`, {}, this.options.authToken) : twilioSignature(url, body, this.options.authToken);
    const started = Date.now();
    const shortPath = (() => {
      try {
        return new URL(target).pathname;
      } catch {
        return target;
      }
    })();
    try {
      const response = await fetch(isGet ? `${target}${target.includes('?') ? '&' : '?'}${query}` : target, {
        method,
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': signature },
        body: isGet ? undefined : query,
      });
      const text = await response.text();
      this.sent += 1;
      if (!response.ok) this.failed += 1;
      this.timeline.record('webhook', `${label} ${shortPath} → ${response.status} (${Date.now() - started}ms)`, { url, params: body, status: response.status, response: text });
      return { ok: response.ok, status: response.status, body: text };
    } catch (err) {
      this.failed += 1;
      this.timeline.record('webhook', `${label} ${shortPath} → FAILED ${(err as Error).message}`, { url, params: body, status: 0 });
      return { ok: false, status: 0, body: '', error: err as Error };
    }
  }
}
