#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { createTwilioSim } from '../sim.js';
import type { PhoneSettings, TwilioSimOptions } from '../options.js';

interface CliConfig extends TwilioSimOptions {
  numbers?: Record<string, { voiceUrl: string; voiceMethod?: string }>;
  phones?: Record<string, PhoneSettings>;
}

function parseArgs(argv: string[]): { config: CliConfig; verbose: boolean } {
  const config: CliConfig = { port: 4010 };
  let verbose = true;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--config') Object.assign(config, JSON.parse(readFileSync(argv[++i], 'utf8')));
    else if (arg === '--port') config.port = Number(argv[++i]);
    else if (arg === '--time-scale') config.timeScale = Number(argv[++i]);
    else if (arg === '--account-sid') config.accountSid = argv[++i];
    else if (arg === '--auth-token') config.authToken = argv[++i];
    else if (arg === '--rewrite') {
      const [from, to] = argv[++i].split('=');
      (config.urlRewrites ??= []).push({ from, to });
    } else if (arg === '--proxy-port') (config.proxy ??= { port: 0 }).port = Number(argv[++i]);
    else if (arg === '--ca-dir') (config.proxy ??= { port: 0 }).caDir = argv[++i];
    else if (arg === '--intercept') ((config.proxy ??= { port: 0 }).intercept ??= []).push(argv[++i]);
    else if (arg === '--allow-origin') (config.allowedOrigins ??= []).push(argv[++i]);
    else if (arg === '--strict') config.strict = true;
    else if (arg === '--quiet') verbose = false;
    else if (arg === '--help' || arg === '-h') {
      console.log(`callsim twilio [--port 4010] [--config file.json] [--time-scale 1] [--account-sid AC..] [--auth-token ..] [--rewrite https://public.example=http://127.0.0.1:3000] [--proxy-port 4011 [--ca-dir dir] [--intercept host]] [--strict] [--quiet]

Runs the Twilio Voice simulator. Browser pages on localhost may call the control API; use --allow-origin http://my-app.test:3000 (repeatable) to allow another page.
 Point your Twilio client at http://127.0.0.1:<port>.
Dashboard: http://127.0.0.1:<port>/_callsim/ui
Proxy mode (--proxy-port): run an app with HTTPS_PROXY pointing at it and trust the printed CA file; its api.twilio.com calls then reach callsim with no code change.
Control API: GET /_callsim/timeline, GET /_callsim/snapshot, POST /_callsim/dial, /numbers, /phones/:id[/answer|decline|hangup], /faults, /reset`);
      process.exit(0);
    }
  }
  return { config, verbose };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args[0] === 'twilio') args.shift();
  const { config, verbose } = parseArgs(args);
  const sim = await createTwilioSim(config);
  for (const [number, settings] of Object.entries(config.numbers ?? {})) sim.configureNumber(number, settings);
  for (const [identity, settings] of Object.entries(config.phones ?? {})) sim.phone(identity, settings);
  if (verbose) sim.timeline.on('entry', (entry) => console.log(sim.timeline.format(entry)));
  console.log(`callsim twilio listening on ${sim.url} (account ${sim.accountSid})`);
  console.log(`Dashboard: ${sim.url}/_callsim/ui`);
  if (sim.proxy) {
    console.log(`Proxy: http://127.0.0.1:${sim.proxy.port}  (api.twilio.com requests are answered by callsim, everything else is tunnelled)`);
    console.log(`Run your app with:  HTTPS_PROXY=http://127.0.0.1:${sim.proxy.port} HTTP_PROXY=http://127.0.0.1:${sim.proxy.port} NODE_EXTRA_CA_CERTS=${sim.proxy.caCertPath}`);
    console.log(`Python: REQUESTS_CA_BUNDLE=${sim.proxy.caCertPath}   Other: SSL_CERT_FILE=${sim.proxy.caCertPath}. Trust this CA only for that process, never system-wide.`);
  }
  const stop = () => void sim.stop().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
