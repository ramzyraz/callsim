import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface StubRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: http.IncomingHttpHeaders;
  body: unknown;
  rawBody: string;
  params: Record<string, string>;
  receivedAt: number;
}

export interface StubReply {
  status?: number;
  headers?: Record<string, string>;
  body?: unknown;
  delayMs?: number;
}

export type StubHandler = StubReply | ((request: StubRequest) => StubReply | Promise<StubReply>);

export type StubFault = { type: 'status'; status: number; body?: unknown } | { type: 'drop' } | { type: 'delay'; ms: number } | { type: 'hang' };

export interface StubRoute {
  method: string;
  pattern: string | RegExp;
  handler: StubHandler;
  hits: number;
}

interface StubFaultRule {
  match?: { method?: string; pathIncludes?: string };
  action: StubFault;
  remaining?: number;
  hits: number;
}

function compile(pattern: string | RegExp): { test: (path: string) => Record<string, string> | null } {
  if (pattern instanceof RegExp) {
    return {
      test: (path) => {
        const match = pattern.exec(path);
        return match ? { ...(match.groups ?? {}) } : null;
      },
    };
  }
  const names: string[] = [];
  const source = pattern
    .split('/')
    .map((segment) => {
      if (segment.startsWith(':')) {
        names.push(segment.slice(1));
        return '([^/]+)';
      }
      if (segment === '*') return '.*';
      return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  const regex = new RegExp(`^${source}/?$`);
  return {
    test: (path) => {
      const match = regex.exec(path);
      if (!match) return null;
      return Object.fromEntries(names.map((name, index) => [name, decodeURIComponent(match[index + 1])]));
    },
  };
}

export class StubServer {
  readonly routes: Array<StubRoute & { matcher: ReturnType<typeof compile> }> = [];
  readonly requests: StubRequest[] = [];
  readonly faults: StubFaultRule[] = [];
  private server: http.Server | null = null;

  constructor(readonly name = 'stub') {}

  get url(): string {
    if (!this.server) throw new Error(`${this.name} is not started`);
    const { port } = this.server.address() as AddressInfo;
    return `http://127.0.0.1:${port}`;
  }

  on(method: string, pattern: string | RegExp, handler: StubHandler): StubRoute {
    const route = { method: method.toUpperCase(), pattern, handler, hits: 0, matcher: compile(pattern) };
    this.routes.unshift(route);
    return route;
  }

  injectFault(action: StubFault, match?: StubFaultRule['match'], times?: number): void {
    this.faults.push({ action, match, remaining: times, hits: 0 });
  }

  clearFaults(): void {
    this.faults.length = 0;
  }

  reset(): void {
    this.routes.length = 0;
    this.requests.length = 0;
    this.faults.length = 0;
  }

  requestsFor(method: string, pattern?: string | RegExp): StubRequest[] {
    const matcher = pattern ? compile(pattern) : null;
    return this.requests.filter((request) => request.method === method.toUpperCase() && (!matcher || matcher.test(request.path)));
  }

  async start(port = 0): Promise<this> {
    this.server = http.createServer((request, response) => {
      void this.handle(request, response).catch((err) => {
        if (!response.headersSent) response.writeHead(500, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: (err as Error).message }));
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(port, '127.0.0.1', resolve));
    return this;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (!server) return;
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private takeFault(method: string, path: string): StubFault | null {
    for (const rule of this.faults) {
      if (rule.remaining !== undefined && rule.remaining <= 0) continue;
      if (rule.match?.method && rule.match.method.toUpperCase() !== method) continue;
      if (rule.match?.pathIncludes && !path.includes(rule.match.pathIncludes)) continue;
      if (rule.remaining !== undefined) rule.remaining -= 1;
      rule.hits += 1;
      return rule.action;
    }
    return null;
  }

  private async handle(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const rawBody = Buffer.concat(chunks).toString('utf8');
    const url = new URL(request.url ?? '/', 'http://stub');
    let body: unknown = rawBody;
    if (rawBody && (request.headers['content-type'] ?? '').includes('json')) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        body = rawBody;
      }
    }
    const method = (request.method ?? 'GET').toUpperCase();
    const base: Omit<StubRequest, 'params'> = { method, path: url.pathname, query: url.searchParams, headers: request.headers, body, rawBody, receivedAt: Date.now() };
    this.requests.push({ ...base, params: {} });

    const fault = this.takeFault(method, url.pathname);
    if (fault?.type === 'drop') {
      request.socket.destroy();
      return;
    }
    if (fault?.type === 'hang') return;
    if (fault?.type === 'delay') await new Promise((resolve) => setTimeout(resolve, fault.ms));
    if (fault?.type === 'status') {
      this.send(response, { status: fault.status, body: fault.body ?? { error: 'injected fault' } });
      return;
    }

    for (const route of this.routes) {
      if (route.method !== method && route.method !== '*') continue;
      const params = route.matcher.test(url.pathname);
      if (!params) continue;
      route.hits += 1;
      const reply = typeof route.handler === 'function' ? await route.handler({ ...base, params }) : route.handler;
      if (reply.delayMs) await new Promise((resolve) => setTimeout(resolve, reply.delayMs));
      this.send(response, reply);
      return;
    }
    this.send(response, { status: 404, body: { error: `no stub for ${method} ${url.pathname}` } });
  }

  private send(response: http.ServerResponse, reply: StubReply): void {
    const body = reply.body === undefined ? '' : typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body);
    const headers = { ...(typeof reply.body === 'object' && reply.body !== null ? { 'content-type': 'application/json' } : {}), ...(reply.headers ?? {}) };
    response.writeHead(reply.status ?? 200, headers);
    response.end(body);
  }
}
