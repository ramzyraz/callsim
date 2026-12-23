# callsim

[![CI](https://github.com/ramzyraz/callsim/actions/workflows/ci.yml/badge.svg)](https://github.com/ramzyraz/callsim/actions/workflows/ci.yml)

**A fake Twilio for local development and CI.** Run your voice application against a simulator that behaves like the real provider: calls ring, answer, time out and hang up, TwiML executes, conferences have participants, and webhooks arrive signed, in order, with the same parameters Twilio sends. No carrier, no tunnel, no bill.

> **Status: early (0.0.x).** The Twilio Voice adapter works and is tested with the official Twilio Node SDK. Its core call flows are checked against real Twilio by an opt-in [contract test suite](packages/twilio/contract/README.md) (five scenarios so far); other behaviour is simulated from Twilio's documentation and not yet verified. Other providers are on the roadmap. Not yet published to npm: use it from source.

## Why not just mock the REST API?

Stateless mocks (Prism on Twilio's OpenAPI spec, canned-response servers) return a plausible JSON body and stop there. Voice bugs live in the lifecycle: two legs ringing at once, the loser being cancelled, a caller hanging up mid-ring, a status callback arriving after the conference ended. callsim models that lifecycle, so you can test it.

## Features

- **Call lifecycle:** `queued`, `initiated`, `ringing`, `in-progress` and the terminal states `completed`, `busy`, `no-answer`, `failed`, `canceled`, with status callbacks and sequence numbers.
- **TwiML engine:** `Say`, `Play`, `Pause`, `Hangup`, `Reject`, `Redirect`, `Gather`, `Record`, `Dial` with `Conference`, `Number` and `Client`.
- **Conferences:** start, end, join and leave events, hold, `endConferenceOnExit`, `startConferenceOnEnter`, `waitUrl`.
- **REST API:** Calls, Conferences, Participants, Recordings, IncomingPhoneNumbers, checked with Basic auth like the real API.
- **Signed webhooks:** `X-Twilio-Signature` validates with the official helper, delivered in order per call and per conference.
- **Simulated people:** phones that answer, decline or ignore after configurable delays, and callers with limited patience.
- **Failure injection:** drop, delay, duplicate or fail any webhook, on demand or at random.
- **Recording and transcription:** recording callbacks, downloadable placeholder media, voicemail and live transcription events. See [docs/RECORDING.md](docs/RECORDING.md).
- **Browser softphone:** a stand-in for `@twilio/voice-sdk`, so an app's own web softphone runs against the simulator. See [docs/VOICE-SDK.md](docs/VOICE-SDK.md).
- **Honest about gaps:** anything callsim ignores is named in the timeline, and `--strict` turns it into a failure. See [docs/DIAGNOSTICS.md](docs/DIAGNOSTICS.md).
- **Stable API:** a small, documented public surface with a version number. See [docs/API.md](docs/API.md).
- **No code changes needed:** a proxy mode redirects an unmodified app's `api.twilio.com` calls to the simulator. Verified with the Node SDK; other languages' settings are documented but untested. See [docs/REDIRECT-APPS.md](docs/REDIRECT-APPS.md).
- **Live dashboard:** `/_callsim/ui`, also an embeddable `<callsim-panel>` web component.
- **Virtual clock:** run long scenarios in milliseconds.

New here? Start with **[docs/GETTING-STARTED.md](docs/GETTING-STARTED.md)**.

## Install

Requires Node.js 22 or newer and pnpm.

```bash
git clone https://github.com/ramzyraz/callsim.git
cd callsim
pnpm install
pnpm build
```

## Quick start

```ts
import { createTwilioSim } from '@callsim/twilio';

const sim = await createTwilioSim({ timeScale: 0.1 });
sim.configureNumber('+15550000100', { voiceUrl: 'http://127.0.0.1:3000/voice' });
sim.phone('alice', { behavior: 'answer', answerAfterSeconds: 2 });
sim.phone('bob', { behavior: 'ignore' });

const caller = await sim.dial({ from: '+15550009001', to: '+15550000100' });
await sim.waitFor(() => sim.conference('room')?.participants.length === 2);
await caller.hangup();

console.log(sim.timeline.entries.map((e) => sim.timeline.format(e)).join('\n'));
await sim.stop();
```

`timeScale` shortens every delay, including the durations callsim reports: a 40-second call at `0.05` reports 2 seconds. Use `1` when a test depends on real durations.

Point your app's Twilio client at `sim.url` instead of `api.twilio.com`. With the official Node SDK, pass an `httpClient` that rewrites the host (see [`packages/twilio/test/sdk.test.ts`](packages/twilio/test/sdk.test.ts)). Credentials default to `AC000…` and `callsim_auth_token`.

## Standalone server

```bash
node packages/twilio/dist/bin/callsim.js twilio --port 4010 --config callsim.json
```

Point any app, in any language, at `http://127.0.0.1:4010`. The simulator is controlled over HTTP under `/_callsim`:

| Route | Purpose |
| --- | --- |
| `POST /numbers` | `{ number, voiceUrl }` configure an incoming number |
| `POST /phones/:id` | `{ behavior, answerAfterSeconds, ... }` configure a simulated phone (`client:<id>`) |
| `POST /phones/:id/answer\|decline\|hangup` | act as that phone |
| `POST /dial` | `{ from, to, patienceSeconds }` start an inbound call |
| `POST /callers/:callSid/hangup\|press`, `GET /callers/:callSid` | act as, or inspect, a caller |
| `POST /faults`, `DELETE /faults` | inject or clear faults |
| `GET /timeline?since=N`, `GET /snapshot`, `POST /reset` | observe and reset |

## Failure injection

Real providers drop, delay and repeat webhooks. Make your app prove it copes:

```ts
sim.injectFault({ match: { label: 'status' }, action: { type: 'duplicate' } });                      // every status callback arrives twice
sim.injectFault({ match: { label: 'inbound' }, action: { type: 'status', status: 503 }, times: 1 });  // voice URL fails once
sim.injectFault({ match: { urlIncludes: '/conference' }, action: { type: 'delay', ms: 2000 } });      // slow conference callbacks
sim.injectFault({ match: { label: 'status:completed' }, action: { type: 'drop' }, probability: 0.3 }); // 30% of completed callbacks vanish
```

Actions: `status` (respond with an error), `drop` (no response), `delay`, `duplicate`. Match on the webhook label (`inbound`, `status:answered`, `conference:participant-join`, `gather-action`, ...) and/or a URL substring. `times` limits uses and `probability` randomises. Every injected fault is written to the timeline.

## Packages

| Package | What it is |
| --- | --- |
| `@callsim/core` | Timeline (event log), clock interface, `waitFor`, generic stub HTTP server |
| `@callsim/twilio` | Twilio Voice adapter: REST API, TwiML interpreter, conferences, signed webhooks, simulated phones, dashboard, CLI |

## Coverage and limits

| | Emulated | Approximated | Not emulated |
| --- | --- | --- | --- |
| Voice REST | Calls, Conferences, Participants, Recordings, IncomingPhoneNumbers | Error codes beyond the common ones | The rest of the REST API |
| TwiML | Say, Play, Pause, Hangup, Reject, Redirect, Gather, Record, Dial + Conference / Number / Client | Say and Play durations are fixed delays; Dial to a number rings the simulated external phone | Enqueue, Stream, Sip |
| Callbacks | Signed, ordered per call, sequence numbers, fault injection | Timing is configurable, not Twilio's | Twilio-side retries, out-of-order delivery |
| Browser softphone | Inbound and outbound Device and Call flow, token expiry and errors on demand | Decline ends as `busy` | Media, reconnect |
| Recording and transcription | Recordings from `<Record>`, `<Dial>`, `<Conference>` and REST, status callbacks, placeholder media, live and voicemail transcription events | Media is a tone or silence; error codes and processing delays are guesses | Real audio, real transcription |
| Everything else | | | Audio, SIP, carrier behaviour, SMS, Verify, rate limits, billing |

A passing run here does not replace a final check against the real provider.

## Security

callsim is a development tool. Run it on your own machine or in CI, not on a shared or public network.

- It listens on `127.0.0.1` by default. The `/_callsim` control API has no login, so binding it to other interfaces (`host: '0.0.0.0'`) exposes it to that network.
- Web pages cannot drive it behind your back: control requests from a browser are refused unless the page is on `localhost` / `127.0.0.1`, or its origin is listed with `--allow-origin` (CLI, repeatable) or `allowedOrigins` (option). A foreign `Host` header is refused too, which blocks DNS rebinding.
- The REST API itself requires the account SID and auth token (Basic auth), like Twilio.
- Proxy mode creates a local CA in `~/.callsim/ca`. It is restricted to `twilio.com` names and its key file is private to you. Trust it for one process only, never system-wide.
- The contract tests never run unless you opt in, only call the two numbers you name, and use an API key you can revoke.

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Contract tests

An opt-in suite runs the same scenarios against real Twilio and against callsim and diffs what an app would observe: callback order, parameters, enumerated values and timing. It currently covers answer and complete, busy, hang-up through the REST API, a two-leg conference, and a conference recording, and all five agree. It needs your own Twilio API key and two numbers, and never runs as part of `pnpm test`. See [packages/twilio/contract](packages/twilio/contract/README.md).

## Roadmap

- More contract scenarios: no-answer, transfer, `<Gather>`, SMS
- `<Record timeout>` (a recording currently ends only at its fixed length, not on silence)
- Out-of-order callback delivery (delay and duplicate exist; reordering does not)
- `<Enqueue>` and `<Queue>`, `<Stream>`
- Load and stress profiles (burst, ramp, soak) with invariant checks and JSON reports
- SMS and message-status webhooks
- Record and replay of real webhook sequences
- Other providers: Telnyx (TeXML), Vonage (NCCO), LiveKit
- Docker image for CI

## Development

```bash
pnpm install
pnpm build
pnpm test
```

## Contributing

Issues and pull requests are welcome. Please run `pnpm build` and `pnpm test` before opening a pull request. When you change what callsim sends, say whether you checked it against real Twilio.

## License

[Apache-2.0](LICENSE)

---

callsim is an independent open-source project and is not affiliated with, endorsed by or sponsored by Twilio Inc. "Twilio" and "TwiML" are trademarks of Twilio Inc., used here only to describe compatibility.
