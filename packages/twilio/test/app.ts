import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface RecordedRequest {
  path: string;
  params: Record<string, string>;
  signature: string | undefined;
  url: string;
}

export type Handler = (req: RecordedRequest) => string | Promise<string>;

export class FakeApp {
  requests: RecordedRequest[] = [];
  private server!: http.Server;
  private routes = new Map<string, Handler>();

  async start(): Promise<void> {
    this.server = http.createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      const params = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
      const url = new URL(request.url ?? '/', this.baseUrl);
      const recorded: RecordedRequest = { path: url.pathname, params, signature: request.headers['x-twilio-signature'] as string | undefined, url: url.toString() };
      this.requests.push(recorded);
      const handler = this.routes.get(url.pathname);
      if (!handler) {
        response.writeHead(204).end();
        return;
      }
      try {
        const body = await handler(recorded);
        response.writeHead(200, { 'content-type': 'text/xml' }).end(body);
      } catch {
        response.writeHead(500).end();
      }
    });
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
  }

  get baseUrl(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  on(path: string, handler: Handler): void {
    this.routes.set(path, handler);
  }

  hits(path: string): RecordedRequest[] {
    return this.requests.filter((request) => request.path === path);
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}

export async function restPost(simUrl: string, accountSid: string, authToken: string, path: string, form: Record<string, string | string[]>): Promise<Response> {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(form)) for (const item of Array.isArray(value) ? value : [value]) body.append(key, item);
  return fetch(`${simUrl}/2010-04-01/Accounts/${accountSid}${path}`, {
    method: 'POST',
    headers: { authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
}
