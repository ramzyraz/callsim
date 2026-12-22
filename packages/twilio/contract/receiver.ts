import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { normalize, type TraceEntry } from './trace.js';

export interface ScenarioRoute {
  twiml: (endpoint: string, params: Record<string, string>) => string | null;
  numbers: Record<string, string>;
  room: string;
}

interface Active {
  t0: number;
  trace: TraceEntry[];
  raw: { stream: string; event: string; params: Record<string, string> }[];
  route: ScenarioRoute;
}

export class Receiver {
  readonly runId = randomBytes(6).toString('hex');
  private active = new Map<string, Active>();
  private server!: http.Server;
  port = 0;

  async start(port: number): Promise<void> {
    this.server = http.createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const url = new URL(request.url ?? '/', 'http://receiver');
      const parts = url.pathname.split('/').filter(Boolean);
      const [prefix, run, target, scenario, ...rest] = parts;
      const state = this.active.get(`${target}/${scenario}`);
      if (prefix !== 'c' || run !== this.runId || !state) {
        response.writeHead(404).end();
        return;
      }
      const params = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
      for (const [key, value] of url.searchParams) params[key] = value;
      const endpoint = rest.join('/');
      const record = (stream: string, event: string) => (state.raw.push({ stream, event, params }), state.trace.push({ t: Date.now() - state.t0, stream, event, params: normalize(params, state.route.numbers, state.route.room) }));
      if (endpoint === 'inbound') record('inbound', params.To ?? 'inbound');
      else if (endpoint.startsWith('leg/')) record(`twiml:${endpoint.replace('/', '')}`, 'fetch');
      else if (endpoint.startsWith('status/')) record(`status:${endpoint.slice(7)}`, params.CallStatus ?? 'status');
      else if (endpoint === 'conf') record('conference', params.StatusCallbackEvent ?? 'conference');
      else if (endpoint === 'rec') record('recording', params.RecordingStatus ?? 'recording');
      const body = state.route.twiml(endpoint, params);
      if (body === null) response.writeHead(200, { 'content-type': 'text/plain' }).end('');
      else response.writeHead(200, { 'content-type': 'text/xml' }).end(`<?xml version="1.0" encoding="UTF-8"?>${body}`);
    });
    await new Promise<void>((resolve) => this.server.listen(port, '127.0.0.1', resolve));
    this.port = (this.server.address() as AddressInfo).port;
  }

  localBase(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  open(target: string, scenario: string, route: ScenarioRoute): Active {
    const state: Active = { t0: Date.now(), trace: [], raw: [], route };
    this.active.set(`${target}/${scenario}`, state);
    return state;
  }

  close(target: string, scenario: string): void {
    this.active.delete(`${target}/${scenario}`);
  }

  record(state: Active, stream: string, event: string, params: Record<string, string>): void {
    state.trace.push({ t: Date.now() - state.t0, stream, event, params });
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}
