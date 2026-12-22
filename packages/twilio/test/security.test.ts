import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTwilioSim, type TwilioSim } from '../src/index.js';
import { ensureCa, startProxy } from '../src/proxy.js';

function request(sim: TwilioSim, headers: Record<string, string>, method = 'GET', route = '/_callsim/snapshot'): Promise<{ status: number; headers: http.IncomingHttpHeaders }> {
  const url = new URL(sim.url);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: url.hostname, port: url.port, path: route, method, headers }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers }));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('control API access', () => {
  let sim: TwilioSim;

  beforeEach(async () => {
    sim = await createTwilioSim({ allowedOrigins: ['http://my-app.test:3000'] });
  });

  afterEach(async () => {
    await sim.stop();
  });

  it('serves non-browser clients and pages on localhost, echoing the origin instead of a wildcard', async () => {
    expect((await request(sim, {})).status).toBe(200);
    const local = await request(sim, { origin: 'http://localhost:5173' });
    expect(local.status).toBe(200);
    expect(local.headers['access-control-allow-origin']).toBe('http://localhost:5173');
  });

  it('refuses requests from other websites, including preflights', async () => {
    expect((await request(sim, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await request(sim, { origin: 'https://evil.example' }, 'POST', '/_callsim/reset')).status).toBe(403);
    const preflight = await request(sim, { origin: 'https://evil.example', 'access-control-request-method': 'POST' }, 'OPTIONS', '/_callsim/dial');
    expect(preflight.status).toBe(403);
    expect(preflight.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('refuses a foreign Host header (DNS rebinding)', async () => {
    expect((await request(sim, { host: 'evil.example:4010' })).status).toBe(403);
  });

  it('lets a page on an explicitly allowed origin in', async () => {
    const allowed = await request(sim, { origin: 'http://my-app.test:3000' });
    expect(allowed.status).toBe(200);
    expect(allowed.headers['access-control-allow-origin']).toBe('http://my-app.test:3000');
    expect((await request(sim, { origin: 'http://my-app.test:3000', host: 'my-app.test:4010' })).status).toBe(200);
  });
});

describe('proxy CA is restricted to twilio.com', () => {
  it('creates a name-constrained CA with a private key file', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'callsim-ca-'));
    const ca = ensureCa(dir);
    const text = execFileSync('openssl', ['x509', '-in', ca.certPath, '-noout', '-text'], { stdio: 'pipe' }).toString();
    expect(text).toMatch(/Name Constraints/);
    expect(text).toMatch(/DNS:twilio\.com/);
    expect(statSync(ca.keyPath).mode & 0o077).toBe(0);
  });

  it('replaces an older unconstrained CA', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'callsim-ca-'));
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'callsim-ca.key'), '-out', path.join(dir, 'callsim-ca.pem'), '-days', '5', '-subj', '/CN=old', '-addext', 'basicConstraints=critical,CA:TRUE'], { stdio: 'pipe' });
    writeFileSync(path.join(dir, 'unrelated.txt'), 'keep me');
    const ca = ensureCa(dir);
    const text = execFileSync('openssl', ['x509', '-in', ca.certPath, '-noout', '-text'], { stdio: 'pipe' }).toString();
    expect(text).toMatch(/Name Constraints/);
    expect(existsSync(path.join(dir, 'unrelated.txt'))).toBe(true);
  });

  it('refuses to intercept hosts outside twilio.com', async () => {
    const server = http.createServer();
    const timeline = { record: () => undefined } as never;
    await expect(startProxy(server, { port: 0, intercept: ['example.com'], caDir: mkdtempSync(path.join(os.tmpdir(), 'callsim-ca-')) }, timeline)).rejects.toThrow(/twilio\.com/);
  });
});
