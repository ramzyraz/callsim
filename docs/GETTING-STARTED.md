# Getting started with callsim (no prior knowledge needed)

## What is this?

When your app places or receives phone calls through Twilio, testing is painful: real calls cost money, need real phones, and you cannot easily make things go wrong on purpose.

**callsim pretends to be Twilio.** Your app talks to callsim exactly like it talks to Twilio. callsim then plays the role of the callers and the agents' phones, so you can test a whole call from start to finish on your own computer, for free, in seconds.

```
Your app  ──(places calls via the Twilio API)──▶  callsim  (fake Twilio)
Your app  ◀──(webhooks: "a call came in")──────   callsim  (plays caller + phones)
```

## What you need

- **Node.js 24 or newer.** Check with `node --version`. Install from https://nodejs.org if missing.
- **pnpm.** Install with `npm install -g pnpm`.

## Step 1: Install and build

```bash
git clone <this repo> callsim
cd callsim
pnpm install
pnpm build
```

## Step 2: Start the simulator

```bash
node packages/twilio/dist/bin/callsim.js twilio --port 4010
```

You should see:

```
callsim twilio listening on http://127.0.0.1:4010
Dashboard: http://127.0.0.1:4010/_callsim/ui
```

Leave this terminal open. Open the **Dashboard** link in your browser.

## Step 3: Take the dashboard tour

The dashboard has two tabs.

**Live tab** (what is happening right now)
- **Calls**: every call, its status (ringing, in-progress, completed...), and a Hang up button for callers.
- **Conferences**: rooms where callers and agents are connected.
- **Simulated phones**: the agents. When a call rings a phone, it lights up and you can press **Answer**, **Decline** or **Hang up** yourself. The dropdown sets what the phone does automatically (`answer`, `decline`, `ignore`, `random`).
- **Dial in as a caller**: pretend to be a customer phoning one of your numbers.
- **Failure injection**: make webhooks to your app fail, slow down or repeat, to see how your app copes.
- **Timeline**: a running log of everything. Click a webhook line to see the exact data sent and the reply. Untick a type to hide it.

**Settings tab** (change anything while it runs, nothing needs a restart)
- **Runtime settings**: speed (Time scale: `0.1` = ten times faster; reported call durations shrink too, so a 40-second call at `0.05` reports 2 seconds), how long things take, what happens on decline, credentials.
- **Phones**: add, rename, delete and configure each phone: how it behaves, how long before it answers (a number like `3` or a range like `2-5`), and how long it talks.
- **Numbers**: the phone numbers callers can dial, and the URL of *your* app that should be told when they ring.
- **Import / export**: save your whole setup as a file and load it again later.

## Step 4: Connect your app

1. In your app, tell the Twilio library to use callsim instead of the real Twilio. With the official Node library:

   ```js
   const client = require('twilio')(accountSid, authToken, {
     // see packages/twilio/test/sdk.test.ts for the small RequestClient that redirects requests
   });
   ```

   The simplest way for any language is to send Twilio REST calls to `http://127.0.0.1:4010` instead of `https://api.twilio.com`.
2. In the dashboard **Settings → Numbers**, add the number your app listens on and your app's webhook URL (for example `http://127.0.0.1:3000/voice/incoming`).
3. In the **Settings** tab set the same Account SID and Auth token your app uses. callsim signs its webhooks with that token, so your app's signature check passes.
4. Go to **Live**, pick the number, press **Dial**. Watch your app react.

## Step 5: Make things go wrong on purpose

In **Failure injection**, add a fault such as `status 503` on label `status` with `times` = `1`. Place a call and watch the Timeline: callsim fails the first status webhook, then your app should recover.

## Using it from code (automated tests)

```ts
import { createTwilioSim } from '@callsim/twilio';

const sim = await createTwilioSim({ port: 4010, timeScale: 0.1 });
sim.configureNumber('+15550000100', { voiceUrl: 'http://127.0.0.1:3000/voice' });
sim.phone('alice', { behavior: 'answer', answerAfterSeconds: 1 });
const caller = await sim.dial({ from: '+15550009001', to: '+15550000100' });
await sim.waitFor(() => caller.status === 'in-progress');
await sim.stop();
```

## Embedding the dashboard in your own web app

```html
<script src="http://127.0.0.1:4010/_callsim/ui/panel.js"></script>
<callsim-panel src="http://127.0.0.1:4010" style="display:block;height:600px"></callsim-panel>
```

Optional attribute `theme="dark"` or `theme="light"`.

## Troubleshooting

| Problem | Fix |
|---|---|
| Dashboard shows "Cannot reach ..." | The simulator is not running, or the port differs. Check the terminal. |
| Port already in use | Start with another port: `--port 4011`. |
| Your app rejects webhooks (403) | Account SID and Auth token must match in your app and in callsim Settings. |
| Webhook shows `FAILED fetch failed` | callsim cannot reach your app's URL. Is your app running at that address? |
| Everything is too slow | Settings → Time scale → `0.1`. |
| Start over | Press **Reset** (top right). |
