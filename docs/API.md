# Public API and versioning

callsim has a small public API. Anything not listed here is internal and can change in any release.

## What is public

From `@callsim/twilio`:

| Export | Purpose |
| --- | --- |
| `createTwilioSim(options)` | Start a simulator. |
| `TwilioSim` | The simulator. Public members: `url`, `accountSid`, `authToken`, `timeline`, `webhooks`, `devices`, `phone()`, `removePhone()`, `dial()`, `configureNumber()`, `calls()`, `call()`, `conferences()`, `conference()`, `injectFault()`, `clearFaults()`, `waitFor()`, `snapshot()`, `exportConfig()`, `importConfig()`, `reset()`, `stop()` |
| `SimPhone`, `CallerPhone`, `ExternalPhone` | The simulated parties. |
| `CallInfo`, `ConferenceInfo`, `ParticipantInfo` | Read-only snapshots returned by `calls()`, `call()`, `conferences()` and `conference()`. |
| `twilioSignature`, `validateTwilioSignature` | Webhook signing helpers. |
| `parseTwiml`, `countryOf`, `geoParams`, `decodeToken` | Helpers. |
| `startProxy`, `ensureCa`, `defaultCaDir`, `DeviceHub` | Proxy mode and the Voice SDK stand-in. |
| `SIM_API_VERSION` | Integer API version, currently `1`. |

From `@callsim/core`: `Timeline`, `VirtualClock`, `realClock`, `waitFor` and the stub server.

The `./voice-sdk` and `./voice-sdk.global` entry points of `@callsim/twilio` are public too.

## Inspecting state

Use the accessors, not the engine:

```ts
sim.calls();
sim.call(sid);
sim.conferences();
sim.conference('room-name');
```

They return plain snapshots. Changing a returned object does not change the simulator.

## Internal

`sim.engine` and everything reachable from it (`Engine`, the call and conference maps, the options object) are internal. They are not exported from the package root and carry no compatibility promise. If you need something that only the engine offers, open an issue so it can become a public accessor.

## Versioning

callsim follows semantic versioning once it reaches 1.0. Until then, minor releases may contain breaking changes to the public API, and they will be listed in the changelog.

`SIM_API_VERSION` is bumped only when the public API changes in a breaking way. Tools built on callsim can compare it with the version they were written for.

An API surface test fails when a public export is added or removed, so every such change is deliberate.
