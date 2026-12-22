# Pointing any app at callsim (no Node preloads)

## The problem

The official Twilio SDKs have no "base URL" setting. In the Node SDK (checked in twilio-node 5.x source) the only knobs are `edge` / `region`, which rewrite `api.twilio.com` to `api.{edge}.{region}.twilio.com`, and a custom `httpClient`. So callsim offers two ways in.

## Option 1: proxy mode (no code change, any language)

Start callsim with a proxy port. Use **the same account SID and auth token your app uses**, because callsim checks the REST credentials:

```bash
node packages/twilio/dist/bin/callsim.js twilio --port 4010 --proxy-port 4011 \
  --account-sid ACxxxxxxxx --auth-token your_token
```

It prints the exact environment to run your app with, for example:

```bash
HTTP_PROXY=http://127.0.0.1:4011 HTTPS_PROXY=http://127.0.0.1:4011 \
NODE_EXTRA_CA_CERTS=$HOME/.callsim/ca/callsim-ca.pem  node server.js
```

How it works: the proxy answers `CONNECT api.twilio.com:443` itself with a certificate signed by a local CA that callsim creates (it uses the `openssl` command; the CA lives in `~/.callsim/ca`, override with `--ca-dir`). Requests to `api.twilio.com` (and `api.<edge>.<region>.twilio.com`) are handled by the simulator. **Every other host is tunnelled untouched**, so the rest of your app keeps working. Add other hostnames with `--intercept host`.

| Runtime | Proxy variable | Trust the CA |
| --- | --- | --- |
| Node (twilio-node) | `HTTP_PROXY` (the SDK reads this one even for HTTPS) | `NODE_EXTRA_CA_CERTS` or `TWILIO_CA_BUNDLE` |
| Python (requests based) | `HTTPS_PROXY` | `REQUESTS_CA_BUNDLE` |
| Others | `HTTPS_PROXY` if the HTTP client honours it | `SSL_CERT_FILE` or the runtime's own setting |

Only the Node row is covered by an automated test here (an unmodified `twilio` client, env vars only). The others follow the standard conventions but are untested; if an SDK ignores proxy variables, use option 2.

**Security:** trust the CA only for the one process (the environment variables above), never in the system or browser trust store. The proxy listens on 127.0.0.1 only. Delete `~/.callsim/ca` to rotate it. The CA is also restricted to `twilio.com` names (an X.509 name constraint), so even if its key leaked it could not sign certificates for other sites, and `--intercept` only accepts `twilio.com` hosts. A CA created by an older version without the restriction is replaced automatically the next time the proxy starts; trust the new file.

## Option 2: a custom HTTP client (Node example)

```ts
import twilio from 'twilio';
import RequestClient from 'twilio/lib/base/RequestClient.js';

class CallsimClient extends RequestClient {
  constructor(private base: string) { super(); }
  request(opts: Parameters<RequestClient['request']>[0]) {
    const u = new URL(opts.uri);
    return super.request({ ...opts, uri: `${this.base}${u.pathname}${u.search}` });
  }
}
const client = twilio(sid, token, { httpClient: new CallsimClient('http://127.0.0.1:4010') });
```

Other official SDKs also accept a custom HTTP client; see their docs. Use it in dev/test builds only.

## Webhooks and signature validation

callsim signs every webhook with `X-Twilio-Signature` using **its auth token**, computed (like Twilio) over the full URL you gave Twilio plus the sorted POST parameters. Validation therefore works unchanged if the app is configured with the same auth token:

```ts
twilio.validateRequest(authToken, req.headers['x-twilio-signature'], publicUrlOfThisRoute, req.body);
```

This is covered by tests with the official helper (valid, wrong token, wrong URL). Two details:

- **Public URL vs local URL.** If your app validates against its public URL (`https://app.example.com/voice`) but callsim must deliver locally, configure `urlRewrites` (`--rewrite https://app.example.com=http://127.0.0.1:3000`). The signature covers the original public URL and delivery goes to the rewritten one, exactly what a tunnel gives you.
- **Auth token.** If your app uses a different token per environment, start callsim with that environment's token (`--auth-token`).

Where does the app's voice URL come from? Either your app updates it through the REST API (`IncomingPhoneNumbers`, which callsim emulates), or you set it with `POST /_callsim/numbers {"number":"+1555...","voiceUrl":"..."}`.

## Browser softphone

The browser SDK is separate: see [VOICE-SDK.md](VOICE-SDK.md) (alias `@twilio/voice-sdk` in a dev build).
