import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import type { Timeline } from '@callsim/core';

export interface ProxyOptions {
  port: number;
  host?: string;
  caDir?: string;
  intercept?: string[];
}

const checkedCas = new Set<string>();
const DEFAULT_INTERCEPT = /^api(\.[a-z0-9-]+)*\.twilio\.com$/i;

export function defaultCaDir(): string {
  return path.join(os.homedir(), '.callsim', 'ca');
}

function openssl(args: string[], cwd: string): void {
  try {
    execFileSync('openssl', args, { cwd, stdio: 'pipe' });
  } catch (err) {
    const detail = (err as { stderr?: Buffer }).stderr?.toString() || (err as Error).message;
    throw new Error(`callsim proxy needs the openssl command to create its local CA (${detail.trim()})`);
  }
}

export function ensureCa(dir: string): { certPath: string; keyPath: string } {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const certPath = path.join(dir, 'callsim-ca.pem');
  const keyPath = path.join(dir, 'callsim-ca.key');
  if (existsSync(certPath) && !checkedCas.has(certPath)) {
    const text = execFileSync('openssl', ['x509', '-in', certPath, '-noout', '-text'], { stdio: 'pipe' }).toString();
    if (!/Name Constraints/i.test(text)) {
      for (const file of readdirSync(dir)) if (/^(callsim-ca\.(pem|key|srl)|leaf-.*\.(pem|key|srl|csr|ext))$/.test(file)) rmSync(path.join(dir, file), { force: true });
    }
    checkedCas.add(certPath);
  }
  if (!existsSync(certPath) || !existsSync(keyPath)) {
    openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyPath, '-out', certPath, '-days', '825', '-subj', '/CN=callsim local CA (testing only)', '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign', '-addext', 'nameConstraints=critical,permitted;DNS:twilio.com'], dir);
    chmodSync(keyPath, 0o600);
  }
  return { certPath, keyPath };
}

function ensureLeaf(dir: string, host: string): { key: string; cert: string } {
  const safe = host.replace(/[^a-z0-9.-]/gi, '_');
  const keyPath = path.join(dir, `leaf-${safe}.key`);
  const certPath = path.join(dir, `leaf-${safe}.pem`);
  const ca = ensureCa(dir);
  if (!existsSync(keyPath) || !existsSync(certPath)) {
    const csr = path.join(dir, `leaf-${safe}.csr`);
    const ext = path.join(dir, `leaf-${safe}.ext`);
    writeFileSync(ext, `subjectAltName=DNS:${host}\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n`);
    openssl(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyPath, '-out', csr, '-subj', `/CN=${host}`], dir);
    openssl(['x509', '-req', '-in', csr, '-CA', ca.certPath, '-CAkey', ca.keyPath, '-CAcreateserial', '-out', certPath, '-days', '825', '-extfile', ext], dir);
    rmSync(csr, { force: true });
    rmSync(ext, { force: true });
  }
  return { key: readFileSync(keyPath, 'utf8'), cert: readFileSync(certPath, 'utf8') };
}

export interface CallsimProxy {
  readonly port: number;
  readonly caCertPath: string;
  close(): Promise<void>;
}

export async function startProxy(simServer: http.Server, options: ProxyOptions, timeline: Timeline): Promise<CallsimProxy> {
  for (const host of options.intercept ?? []) {
    if (!/(^|\.)twilio\.com$/i.test(host)) throw new Error(`callsim proxy can only intercept twilio.com hosts (its local CA is restricted to twilio.com for safety); got "${host}"`);
  }
  const dir = options.caDir ?? defaultCaDir();
  const ca = ensureCa(dir);
  const extra = new Set((options.intercept ?? []).map((host) => host.toLowerCase()));
  const intercepted = (host: string) => DEFAULT_INTERCEPT.test(host) || extra.has(host.toLowerCase());
  const contexts = new Map<string, tls.SecureContext>();
  const contextFor = (host: string) => {
    let context = contexts.get(host);
    if (!context) {
      context = tls.createSecureContext(ensureLeaf(dir, host));
      contexts.set(host, context);
    }
    return context;
  };
  const sockets = new Set<net.Socket>();
  const track = (socket: net.Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => undefined);
  };

  const server = http.createServer((request, response) => {
    let target: URL;
    try {
      target = new URL(request.url ?? '');
    } catch {
      response.writeHead(400).end('callsim proxy: send absolute URLs or CONNECT');
      return;
    }
    const upstream = http.request(target, { method: request.method, headers: request.headers }, (reply) => {
      response.writeHead(reply.statusCode ?? 502, reply.headers);
      reply.pipe(response);
    });
    upstream.on('error', () => response.writeHead(502).end());
    request.pipe(upstream);
  });
  server.on('connection', track);
  server.on('connect', (request, clientSocket: net.Socket, head: Buffer) => {
    const [host = '', portText = '443'] = (request.url ?? '').split(':');
    if (intercepted(host)) {
      try {
        const context = contextFor(host);
        clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        const secure = new tls.TLSSocket(clientSocket, { isServer: true, secureContext: context });
        secure.on('error', () => undefined);
        track(secure);
        if (head.length > 0) secure.unshift(head);
        timeline.record('proxy', `intercepted CONNECT ${host}:${portText} → callsim`);
        simServer.emit('connection', secure);
      } catch (err) {
        timeline.record('error', `proxy could not intercept ${host}: ${(err as Error).message}`);
        clientSocket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
      }
      return;
    }
    const upstream = net.connect(Number(portText), host, () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length > 0) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    track(upstream);
    upstream.on('error', () => clientSocket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'));
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.host ?? '127.0.0.1', resolve);
  });
  const port = (server.address() as net.AddressInfo).port;
  return {
    port,
    caCertPath: ca.certPath,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}
