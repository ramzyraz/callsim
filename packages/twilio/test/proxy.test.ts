import { execFile } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import twilio from 'twilio';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTwilioSim, type TwilioSim } from '../src/index.js';
import { FakeApp } from './app.js';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
let sim: TwilioSim;
let app: FakeApp;

beforeEach(async () => {
  app = new FakeApp();
  await app.start();
  sim = await createTwilioSim({ timeScale: 0.05, delays: { restResponseGapMs: 5, ringingAfterMs: 10, sayMs: 10, playMs: 10, recordSeconds: 1 }, proxy: { port: 0, caDir: mkdtempSync(path.join(os.tmpdir(), 'callsim-ca-')) } });
});

afterEach(async () => {
  await sim.stop();
  await app.stop();
});

describe('proxy mode', () => {
  it('an unmodified Twilio Node client reaches callsim through HTTPS_PROXY with only env vars', async () => {
    app.on('/join', () => '<Response><Hangup/></Response>');
    sim.phone('alice', { behavior: 'answer', answerAfterSeconds: 1 });
    const proxy = `http://127.0.0.1:${sim.proxy!.port}`;
    const { stdout } = await run(process.execPath, [path.join(here, 'fixtures', 'proxy-client.mjs')], {
      cwd: path.join(here, '..'),
      env: { ...process.env, HTTPS_PROXY: proxy, HTTP_PROXY: proxy, NODE_EXTRA_CA_CERTS: sim.proxy!.caCertPath, SIM_SID: sim.accountSid, SIM_TOKEN: sim.authToken, SIM_URL: `${app.baseUrl}/join` },
    });
    const result = JSON.parse(stdout.trim());
    expect(result.sid).toMatch(/^CA/);
    expect(sim.engine.calls.has(result.sid)).toBe(true);
    expect(sim.timeline.entries.some((entry) => /intercepted CONNECT api\.twilio\.com/.test(entry.message ?? ''))).toBe(true);
  });

  it('tunnels other hosts untouched', async () => {
    const echo = net.createServer((socket) => socket.on('data', (chunk) => socket.write(chunk)));
    await new Promise<void>((resolve) => echo.listen(0, '127.0.0.1', resolve));
    const echoPort = (echo.address() as net.AddressInfo).port;
    const socket = net.connect(sim.proxy!.port, '127.0.0.1');
    const reply = await new Promise<string>((resolve) => {
      let buffer = '';
      socket.on('data', (chunk) => {
        buffer += chunk.toString();
        if (buffer.includes('\r\n\r\n') && !buffer.endsWith('hello')) socket.write('hello');
        if (buffer.endsWith('hello')) resolve(buffer);
      });
      socket.write(`CONNECT 127.0.0.1:${echoPort} HTTP/1.1\r\nHost: 127.0.0.1:${echoPort}\r\n\r\n`);
    });
    expect(reply.startsWith('HTTP/1.1 200')).toBe(true);
    expect(reply.endsWith('hello')).toBe(true);
    socket.destroy();
    await new Promise<void>((resolve) => echo.close(() => resolve()));
  });
});

describe('webhook signatures', () => {
  it('the official Twilio helper validates what callsim sends, using the auth token and the original URL', async () => {
    app.on('/voice', () => '<Response><Hangup/></Response>');
    sim.configureNumber('+15550000100', { voiceUrl: `${app.baseUrl}/voice` });
    await sim.dial({ from: '+15550009001', to: '+15550000100' });
    await sim.waitFor(() => app.hits('/voice').length === 1, { message: 'voice webhook' });
    const hit = app.hits('/voice')[0]!;
    expect(twilio.validateRequest(sim.authToken, hit.signature as string, `${app.baseUrl}/voice`, hit.params)).toBe(true);
    expect(twilio.validateRequest('another-token', hit.signature as string, `${app.baseUrl}/voice`, hit.params)).toBe(false);
    expect(twilio.validateRequest(sim.authToken, hit.signature as string, `https://other.example/voice`, hit.params)).toBe(false);
  });

  it('with a URL rewrite the signature covers the public URL while delivery goes to the local one', async () => {
    await sim.stop();
    sim = await createTwilioSim({ timeScale: 0.05, urlRewrites: [{ from: 'https://app.example.test', to: app.baseUrl }] });
    app.on('/voice', () => '<Response><Hangup/></Response>');
    sim.configureNumber('+15550000100', { voiceUrl: 'https://app.example.test/voice' });
    await sim.dial({ from: '+15550009001', to: '+15550000100' });
    await sim.waitFor(() => app.hits('/voice').length === 1, { message: 'voice webhook' });
    const hit = app.hits('/voice')[0]!;
    expect(twilio.validateRequest(sim.authToken, hit.signature as string, 'https://app.example.test/voice', hit.params)).toBe(true);
    expect(twilio.validateRequest(sim.authToken, hit.signature as string, `${app.baseUrl}/voice`, hit.params)).toBe(false);
  });
});
