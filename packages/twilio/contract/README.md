# Contract tests: callsim vs real Twilio

Runs the same scenarios against real Twilio and against callsim, then diffs what an app would see: callback order per stream, parameters present, enumerated values (`CallStatus`, `RecordingStatus`...), and timing. A divergence fails the **simulator** side: fix callsim, or record it in `known-divergences.json` with a reason.

**Opt-in only.** `pnpm test` never runs these (files are `*.contract.ts`, config is separate).

## Scenarios

| Name | What it checks |
| --- | --- |
| `outbound-answer-completed` | Status callbacks initiated, ringing, answered, completed; TwiML fetch parameters |
| `outbound-busy` | Callee rejects with reason busy: terminal status and callbacks |
| `remote-hangup-via-rest` | App ends an in-progress call with the REST API |
| `conference-two-legs` | Conference start, join, leave, end events and leg callbacks |
| `conference-recording` | `record-from-start`: recording status callback parameters and media download (the recording is deleted afterwards) |

Not covered: no-answer (a Twilio number can't be made to ring without answering), carrier-level behaviour, Twilio-side retries.

## Safety (what stops it touching the wrong thing)

- Needs two numbers you name (`CONTRACT_NUMBER_A/B`). Every call is checked against that allowlist; any other number is refused.
- Refuses to start unless both numbers belong to the account, have a **blank voice URL**, no TwiML app or SIP trunk, and have received no calls in the last 7 days from numbers outside the allowlist.
- Hard cap on calls per run (default 10, `CONTRACT_MAX_CALLS`) and 60 s per call (`timeLimit`).
- Only touches calls and recordings it created itself; hangs up anything left over.
- Uses an **API key**, not the account auth token, so you can revoke it afterwards.
- The webhook URL contains a random per-run token, and the receiver listens on 127.0.0.1 only.

What it changes on the account: the **voice URL of the two allowlisted numbers** (set per scenario, restored to its original value afterwards and verified; if restoring fails it prints which number to fix in the Console). It places up to 7 calls and 1 recording: cents per run.

## Run it

1. Console: Account, API keys & tokens, create a Standard API key. Keep the SID (`SK...`) and secret.
2. Start a tunnel to the receiver port: `ngrok http 4099` and note the `https://` URL.
3. From `packages/twilio`:

```bash
export TWILIO_ACCOUNT_SID=AC...        TWILIO_API_KEY=SK...        TWILIO_API_SECRET=...
export CONTRACT_NUMBER_A=+45...        CONTRACT_NUMBER_B=+45...
export CONTRACT_PUBLIC_URL=https://xxxx.ngrok-free.app
CALLSIM_CONTRACT=1 pnpm contract
# one scenario: CONTRACT_ONLY=outbound-busy ; timing enforcement later: CONTRACT_STRICT_TIMING=1
```

A JSON report (including timing gaps for both sides) is written to `contract/reports/`.

Check the harness itself without Twilio: `CALLSIM_CONTRACT=1 CALLSIM_CONTRACT_DRY_RUN=1 pnpm contract` (callsim against callsim; must show 0 failing).

## Verified findings (2026-12-22)

First real run found and fixed: location fields (`FromCountry`...) on every callback, `SipResponseCode` on terminal callbacks, conference participant and end fields, recording `ErrorCode`, no `RecordingTrack` on conference recordings. Twilio quirks the harness accounts for: a callee needs a verb that answers (`<Say>`; a lone `<Pause>` is not answered), conference callback order is not fixed (compared as a set), and the first call right after a number's voice URL changes can fail (4 s settle delay).

## Reading a new run

Expect divergences: this is the first time callsim is compared with Twilio. For each failure either fix callsim, or add an entry to `known-divergences.json`: `{ "scenario": "...", "stream": "status:1", "kind": "missing-key", "event": "ringing", "key": "Called", "reason": "..." }`. Timing is report-only for now.
