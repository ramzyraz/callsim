import type { Engine } from './engine.js';
import type { PhoneSettings, ResolvedOptions, SecondsSpec } from './options.js';
import type { Call, Party, RingDecision } from './types.js';

function pickWeighted(weights: Record<string, number>): string {
  const entries = Object.entries(weights).filter(([, weight]) => weight > 0);
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = Math.random() * total;
  for (const [name, weight] of entries) {
    roll -= weight;
    if (roll <= 0) return name;
  }
  return entries[0]?.[0] ?? 'answer';
}

function secondsFrom(value: SecondsSpec | null | undefined, fallback: number): number {
  if (Array.isArray(value)) {
    const [min, max] = value;
    return min + Math.random() * Math.max(0, max - min);
  }
  return typeof value === 'number' ? value : fallback;
}

const never = <T>() => new Promise<T>(() => undefined);

export type PhoneEventType = 'ring' | 'answered' | 'ended';

export class SimPhone implements Party {
  active: Call | null = null;
  readonly listeners = new Set<(type: PhoneEventType, call: Call) => void>();
  private timers = new Set<unknown>();

  constructor(
    private readonly engine: Engine,
    private readonly options: ResolvedOptions,
    readonly identity: string,
    public settings: PhoneSettings
  ) {}

  get name(): string {
    return this.settings.name || this.identity;
  }

  reset(): void {
    for (const timer of this.timers) this.engine.clock.clearTimeout(timer);
    this.timers.clear();
    this.active = null;
  }

  pendingRings(): Call[] {
    return [...this.engine.calls.values()].filter((call) => call.kind === 'client-leg' && call.to === `client:${this.identity}` && call.status === 'ringing' && call.ringResolve);
  }

  private delay(seconds: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = this.engine.clock.setTimeout(() => {
        this.timers.delete(timer);
        resolve();
      }, this.engine.ms(seconds));
      this.timers.add(timer);
    });
  }

  private notify(type: PhoneEventType, call: Call): void {
    for (const listener of this.listeners) listener(type, call);
  }

  async onRing(call: Call): Promise<RingDecision> {
    this.engine.timeline.record('phone', `${this.name} (${this.identity}) rings – caller ${call.customParams.From || call.from}`, { callSid: call.sid });
    this.notify('ring', call);
    let behavior = this.settings.behavior || 'answer';
    if (behavior === 'random') behavior = pickWeighted(this.options.randomWeights) as typeof behavior;
    if (behavior === 'answer') {
      await this.delay(secondsFrom(this.settings.answerAfterSeconds, 3));
      return { action: 'answer' };
    }
    if (behavior === 'decline') {
      await this.delay(secondsFrom(this.settings.declineAfterSeconds, 2));
      return { action: 'decline' };
    }
    return never<RingDecision>();
  }

  onAnswered(call: Call): void {
    this.active = call;
    this.notify('answered', call);
    const talk = this.settings.talkSeconds;
    if (typeof talk === 'number' || Array.isArray(talk)) {
      const timer = this.engine.clock.setTimeout(() => {
        this.timers.delete(timer);
        if (!call.ended) this.engine.endCall(call, 'completed', 'phone finished talking').catch(() => undefined);
      }, this.engine.ms(secondsFrom(talk, 10)));
      this.timers.add(timer);
      call.timers.add(timer);
    }
  }

  onCallEnded(call: Call): void {
    if (this.active === call) this.active = null;
    this.notify('ended', call);
  }

  answer(callSid?: string): boolean {
    const call = callSid ? this.engine.calls.get(callSid) : this.pendingRings()[0];
    return call ? this.engine.decideRing(call, { action: 'answer' }) : false;
  }

  decline(callSid?: string): boolean {
    const call = callSid ? this.engine.calls.get(callSid) : this.pendingRings()[0];
    return call ? this.engine.decideRing(call, { action: 'decline' }) : false;
  }

  hangup(): boolean {
    if (!this.active || this.active.ended) return false;
    this.engine.endCall(this.active, 'completed', 'phone hangs up').catch(() => undefined);
    return true;
  }

  legs(): Call[] {
    return [...this.engine.calls.values()].filter((call) => call.kind === 'client-leg' && call.to === `client:${this.identity}`);
  }
}

export class ExternalPhone implements Party {
  constructor(
    private readonly engine: Engine,
    private readonly settings: PhoneSettings
  ) {}

  async onRing(call: Call): Promise<RingDecision> {
    this.engine.timeline.record('phone', `external phone ${call.to} rings`, { callSid: call.sid });
    if (this.settings.behavior === 'answer') {
      await new Promise((resolve) => this.engine.clock.setTimeout(() => resolve(undefined), this.engine.ms(secondsFrom(this.settings.answerAfterSeconds, 2))));
      return { action: 'answer' };
    }
    if (this.settings.behavior === 'decline') return { action: 'decline' };
    return never<RingDecision>();
  }

  onAnswered(): void {}
}

export class CallerPhone {
  constructor(
    private readonly engine: Engine,
    readonly call: Call,
    options: { patienceSeconds?: number } = {}
  ) {
    if (options.patienceSeconds) {
      const timer = engine.clock.setTimeout(() => {
        if (!call.ended) {
          engine.timeline.record('caller', `${call.from} gives up after ${options.patienceSeconds}s`);
          engine.hangup(call, 'caller lost patience').catch(() => undefined);
        }
      }, engine.ms(options.patienceSeconds));
      call.timers.add(timer);
    }
  }

  get sid(): string {
    return this.call.sid;
  }

  get status(): string {
    return this.call.status;
  }

  get ended(): boolean {
    return this.call.ended;
  }

  get heard(): string[] {
    return this.call.heard.map((item) => `${item.kind}:${item.text}`);
  }

  hangup(): Promise<void> {
    return this.engine.hangup(this.call, 'caller hangs up');
  }

  press(digits: string): boolean {
    return this.engine.pressDigits(this.call, digits);
  }
}
