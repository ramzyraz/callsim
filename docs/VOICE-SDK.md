# Browser Voice SDK stand-in

Lets an app's own browser softphone run against callsim. Instead of Twilio's WebRTC SDK, the page loads a small stand-in that signals callsim over `fetch` and `EventSource`. An incoming simulated call raises `incoming` in the page, and `accept()` / `reject()` / `disconnect()` drive the same engine state as a simulated phone. No audio is produced or captured.

## Try it in 30 seconds

```bash
node packages/twilio/dist/bin/callsim.js twilio --port 4010
# open http://127.0.0.1:4010/_callsim/ui/voice-demo
```

Press Register, then Ring me, then Answer. The demo also has buttons to fire `tokenWillExpire`, expire the token, and raise a mic error.

## Use it in your app

Alias the package name in a dev or sim build only, so production never contains it.

```ts
// vite.config.ts (sim mode only)
resolve: { alias: { '@twilio/voice-sdk': '@callsim/twilio/voice-sdk' } }
```

Tell it where callsim runs, first match wins: `new Device(token, { callsimUrl })`, `globalThis.__CALLSIM_URL__`, `localStorage['callsim.url']`, the origin the file was served from (`/_callsim/sdk/voice-sdk.js`), then `http://127.0.0.1:4010`.

The simulator must route the agent leg to `client:<identity>` (your server's `Calls.create` to a Client target). The identity is read from the token's `grants.identity`. Tokens are **not verified**; only `grants.identity` and `exp` are read.

## What is emulated

`Device`: `register()`, `unregister()`, `updateToken()`, `disconnectAll()`, `destroy()`, `state`, `token`, `identity`, `calls`, `isBusy`, events `registering`, `registered`, `unregistered`, `incoming`, `tokenWillExpire`, `error`.
`Call` (incoming): `accept()`, `reject()`, `ignore()`, `disconnect()`, `mute()`, `isMuted()`, `sendDigits()`, `status()`, `getSid()`, `parameters` (`From`, `To`, `CallSid`, `AccountSid`, plus any `<Parameter>` values), `customParameters`, events `accept`, `reject`, `cancel`, `disconnect`, `mute`.
Statics: `Call.Codec`, `Call.State`, `Device.State`, `Device.EventName`, `Device.isSupported`.

**Semantics**
- Remote end after accept raises `disconnect`; the app cancelling a ringing leg (REST `Status=canceled`) raises `cancel`; `reject()` raises `reject` and the leg ends as `busy` (configurable `declineStatus`).
- A device that registers while a call is already ringing receives it.
- While a device is unregistered (token expired), calls to it ring out unseen.

## Not emulated

real media and audio devices (`device.audio` exists and accepts every call, but does nothing: sound toggles are remembered, device lists are empty, and `speakerDevices.set()` / `setInputDevice()` only store the choice), `Call.sendMessage`, edge failover, `closeProtection`, `allowIncomingWhileBusy`, `Call.postFeedback` (no-op), reconnect states. `sendDigits` and `mute` are recorded in the timeline only.

## Outbound calls (`Device.connect`)

`device.connect({ params: { To, ...yours } })` behaves like Twilio with a TwiML App: callsim posts to your **TwiML App voice URL** with `From=client:<identity>` plus every param, runs the TwiML you return, and the page gets `ringing`, `accept` (when the callee answers, or immediately for `<Conference>`), and `disconnect` (remote end, decline, failure, or your own `disconnect()`).

Set the URL with `POST /_callsim/voice/twiml-app {"voiceUrl":"http://localhost:3000/voice"}`, `voice: { outboundVoiceUrl }` in options, or the Settings tab ("Browser softphone"). Without it the call fails and the timeline says why.

Supported `<Dial>` targets: `<Conference>`, `<Number>` (rings the simulated external phone, see `externalPhone` settings) and `<Client>` (rings another registered browser device or simulated phone). `callerId`, `timeout` and `action` (with `DialCallStatus`) are honoured. Relative `action`/`Redirect` URLs resolve against the URL that returned the TwiML.

## Testing token problems

| Goal | How |
| --- | --- |
| Token that really expires (e.g. 1h) | Use a `VirtualClock`, register a token with `exp`, then `POST /_callsim/clock {"advanceSeconds":3600}`. `tokenWillExpire` fires 10s before `exp` (`voice.tokenWillExpireSeconds`), then the device gets error `20104` and is unregistered. Turn off with `voice: { enforceTokenExpiry: false }`. |
| Fire `tokenWillExpire` now | `POST /_callsim/devices/:identity/fire {"event":"tokenWillExpire"}` |
| Expire the token now | `POST /_callsim/devices/:identity/expire-token` (error `20104`, device unregistered) |
| Any device error, e.g. mic denied | `POST /_callsim/devices/:identity/fire {"event":"error","code":31208,"message":"..."}` |
| Refuse refreshed tokens | `POST /_callsim/voice/tokens {"identity":"bob","reject":true}` (updateToken then errors `20101`) |

`updateToken()` with a valid token re-registers the device and replays any ringing calls.

## Control routes

`GET/POST /_callsim/devices`, `DELETE /_callsim/devices/:id`, `POST .../:id/token`, `.../:id/fire`, `.../:id/expire-token`, `.../:id/ring` (demo call), `.../:id/calls/:sid/{accept,reject,disconnect,mute,digits}`, SSE `GET .../:id/events`, `POST /_callsim/voice/tokens`.

## Plain script build (`window.Twilio.Device`)

Apps that load the real SDK with a plain `<script>` tag (for example `twilio.min.js` in a browser extension or a static page) can swap in `voice-sdk.global.js`. It is a classic script with no module syntax and sets `window.Twilio` to `{ Device, Call, TwilioError }`, the same shape as the real UMD bundle.

- File: `dist/ui/voice-sdk.global.js` (package export `@callsim/twilio/voice-sdk.global`), also served at `/_callsim/sdk/voice-sdk.global.js`.
- Where the simulator is, first match wins: `new Device(token, { callsimUrl })`, `data-callsim-url="http://127.0.0.1:4010"` on the script tag, `globalThis.__CALLSIM_URL__` set before the script loads, `localStorage 'callsim.url'`, the origin the script was served from, then `http://127.0.0.1:4010`. Use an absolute URL when the page is not served by callsim (for example `chrome-extension://`).
- Tokens are not fetched by callsim: your app gets its token the way it always does and passes it to `new Device(token, options)`. Options the real SDK takes (`logLevel`, `codecPreferences`, ...) are accepted and ignored.
- Allow the page's origin: control requests from a browser page are refused unless its origin is `localhost` or listed. Start callsim with `--allow-origin chrome-extension://<extension-id>` (repeatable), or set `allowedOrigins` in the options. The simulator's host stays loopback, so only the origin needs allowing.
- Extensions also need permission to reach the simulator, for example `http://127.0.0.1:4010/*` in the manifest's `host_permissions` and, for pages with a strict content security policy, in `connect-src`.

