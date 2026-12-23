# Unsupported input: warnings and strict mode

callsim does not simulate all of Twilio. When an app sends something callsim ignores, a test can pass for the wrong reason, so callsim says so.

## Warnings (default)

Anything callsim ignores is written to the timeline as a `warn` entry that names the exact attribute, element or parameter. The call or request carries on as before.

Three wordings tell you what kind of problem it is:

- `is valid Twilio and accepted, but callsim does not simulate it (it does not change the call flow)`: a real attribute or parameter that only affects audio or metadata, such as `<Say language>`, `<Say voice>`, `<Record playBeep>`, `<Record trim>`, `<Conference beep>` or the `Trim` call parameter.
- `valid Twilio but not simulated by callsim`: a real Twilio feature that would change what happens, such as `<Dial answerOnBridge>`, `<Gather input="speech">`, `<Number url>`, `<Dial timeLimit>`, the `MachineDetection` call parameter, or `StatusCallback` on a phone number.
- `not a recognised Twilio name (misspelled?)`: a name callsim does not know at all, which is often a typo.

Each warning appears once per call and name for TwiML, and once per endpoint and parameter for REST, until `sim.reset()`.

## Strict mode

Turn warnings into failures with the `strict` option or `--strict` on the command line:

```ts
const sim = await createTwilioSim({ strict: true });
```

- Only the second and third kinds fail. Attributes that do not change the call flow still produce a warning but never fail a call or a request.
- A REST request with an unsupported parameter is rejected with HTTP 400, code 20001 and a message starting `callsim strict:`.
- A TwiML document with an unsupported attribute, element or verb fails the call at that verb: the timeline shows an `error` entry and the call ends as `failed`.

Strict mode is off by default.
