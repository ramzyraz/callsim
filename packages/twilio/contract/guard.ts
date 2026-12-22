const E164 = /^\+[1-9][0-9]{6,14}$/;

export class GuardError extends Error {}

export class SafetyGuard {
  readonly allowed: Set<string>;
  private calls = 0;
  readonly ownCalls = new Set<string>();
  readonly ownRecordings = new Set<string>();

  constructor(
    numbers: string[],
    readonly maxCalls = 10,
    readonly maxCallSeconds = 60
  ) {
    for (const number of numbers) if (!E164.test(number)) throw new GuardError(`"${number}" is not an E.164 number`);
    if (new Set(numbers).size !== numbers.length) throw new GuardError('the allowlist contains a duplicate number');
    this.allowed = new Set(numbers);
  }

  assertNumber(number: string, what = 'number'): void {
    if (!this.allowed.has(number)) throw new GuardError(`${what} ${number} is not on the contract-test allowlist; refusing`);
  }

  beforeCall(from: string, to: string): void {
    this.assertNumber(from, 'caller');
    this.assertNumber(to, 'callee');
    if (from === to) throw new GuardError('a call from a number to itself is not allowed');
    this.calls += 1;
    if (this.calls > this.maxCalls) throw new GuardError(`call cap of ${this.maxCalls} reached; refusing to place more calls`);
  }

  assertOwnCall(sid: string): void {
    if (!this.ownCalls.has(sid)) throw new GuardError(`call ${sid} was not created by this run; refusing to touch it`);
  }

  assertOwnRecording(sid: string): void {
    if (!this.ownRecordings.has(sid)) throw new GuardError(`recording ${sid} was not created by this run; refusing to touch it`);
  }

  get callsPlaced(): number {
    return this.calls;
  }
}
