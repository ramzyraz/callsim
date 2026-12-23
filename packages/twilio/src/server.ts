import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Engine, RestError } from './engine.js';
import type { ResolvedOptions } from './options.js';
import { readFileSync } from 'node:fs';
import type { Timeline, TimelineEntry } from '@callsim/core';

function readBody(request: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    request.on('error', reject);
  });
}

function send(response: http.ServerResponse, status: number, payload?: unknown): void {
  if (status === 204) {
    response.writeHead(204);
    response.end();
    return;
  }
  const body = JSON.stringify(payload);
  response.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
  response.end(body);
}

function page(key: string, items: unknown[], request: http.IncomingMessage) {
  return { [key]: items, page: 0, page_size: items.length, start: 0, end: Math.max(0, items.length - 1), uri: request.url, first_page_uri: request.url, next_page_uri: null, previous_page_uri: null };
}

function authorized(request: http.IncomingMessage, options: ResolvedOptions): boolean {
  const header = request.headers.authorization;
  if (!header?.startsWith('Basic ')) return false;
  const [user, pass] = Buffer.from(header.slice(6), 'base64').toString('utf8').split(':');
  return user === options.accountSid && pass === options.authToken;
}

const UI_DIR = new URL('./ui/', import.meta.url);
const uiAsset = (name: string): string => readFileSync(new URL(name, UI_DIR), 'utf8');
const CORS = { 'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS', 'access-control-allow-headers': 'content-type,authorization', vary: 'origin' };
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function hostnameOf(value: string): string | null {
  try {
    return new URL(value.includes('://') ? value : `http://${value}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function controlAccess(request: http.IncomingMessage, options: ResolvedOptions): { ok: boolean; origin: string | null } {
  const allowed = options.allowedOrigins.map((entry) => entry.toLowerCase());
  const allowedHosts = new Set(allowed.map((entry) => hostnameOf(entry)));
  const origin = typeof request.headers.origin === 'string' ? request.headers.origin : null;
  if (origin) {
    const name = hostnameOf(origin);
    if (!(name && LOOPBACK_HOSTS.has(name)) && !allowed.includes(origin.toLowerCase())) return { ok: false, origin };
  }
  if (LOOPBACK_HOSTS.has(options.host) || options.host === '::1') {
    const hostName = hostnameOf(request.headers.host ?? '');
    if (!hostName || !(LOOPBACK_HOSTS.has(hostName) || allowedHosts.has(hostName))) return { ok: false, origin };
  }
  return { ok: true, origin };
}

export interface ServerExtras {
  snapshot: () => unknown;
  openDeviceStream?: (identity: string, write: (event: string, data: unknown) => void) => (() => void) | null;
}

export type ControlHandler = (method: string, path: string, query: URLSearchParams, body: unknown) => Promise<{ status: number; payload?: unknown } | null>;

export function startRestServer(engine: Engine, options: ResolvedOptions, timeline: Timeline, control?: ControlHandler, extras?: ServerExtras): Promise<http.Server> {
  const accountPrefix = '/2010-04-01/Accounts/';
  const server = http.createServer(async (request, response) => {
    engine.restRequests += 1;
    try {
      const url = new URL(request.url ?? '/', 'http://callsim');
      if (url.pathname.startsWith('/_callsim')) {
        const access = controlAccess(request, options);
        if (!access.ok) {
          response.writeHead(403, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'callsim control API: origin or host not allowed. Use a localhost page, or pass --allow-origin / allowedOrigins for yours.' }));
          return;
        }
        for (const [key, value] of Object.entries(CORS)) response.setHeader(key, value);
        if (access.origin) response.setHeader('access-control-allow-origin', access.origin);
        if (request.method === 'OPTIONS') {
          response.writeHead(204).end();
          return;
        }
      }
      if (url.pathname === '/_callsim/ui' || url.pathname === '/_callsim/ui/') {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(uiAsset('index.html'));
        return;
      }
      if (url.pathname === '/_callsim/ui/embed-demo') {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(uiAsset('embed-demo.html'));
        return;
      }
      if (url.pathname === '/_callsim/ui/panel.js') {
        response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' }).end(uiAsset('panel.js'));
        return;
      }
      if (url.pathname === '/_callsim/twiml/demo') {
        response.writeHead(200, { 'content-type': 'text/xml' }).end('<?xml version="1.0" encoding="UTF-8"?><Response><Dial><Conference>callsim-demo</Conference></Dial></Response>');
        return;
      }
      if (url.pathname === '/_callsim/ui/voice-demo') {
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(uiAsset('voice-demo.html'));
        return;
      }
      if (url.pathname === '/_callsim/sdk/voice-sdk.js') {
        response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' }).end(uiAsset('voice-sdk.js'));
        return;
      }
      if (url.pathname === '/_callsim/sdk/voice-sdk.global.js') {
        response.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' }).end(readFileSync(new URL('./ui/voice-sdk.global.js', import.meta.url), 'utf8'));
        return;
      }
      const deviceStream = /^\/_callsim\/devices\/([^/]+)\/events$/.exec(url.pathname);
      if (deviceStream && extras?.openDeviceStream) {
        const identity = decodeURIComponent(deviceStream[1] as string);
        response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
        const close = extras.openDeviceStream(identity, (event, data) => response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        if (!close) {
          response.write(`event: error\ndata: ${JSON.stringify({ code: 31000, message: `no registered device for ${identity}` })}\n\n`);
          response.end();
          return;
        }
        const keepalive = setInterval(() => response.write(': keepalive\n\n'), 15000);
        request.on('close', () => {
          clearInterval(keepalive);
          close();
        });
        return;
      }
      if (url.pathname === '/_callsim/events' && extras) {
        response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
        const write = (event: string, data: unknown) => response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        for (const entry of timeline.entries.slice(-500)) write('entry', entry);
        write('snapshot', extras.snapshot());
        let dirty = false;
        const onEntry = (entry: TimelineEntry) => {
          dirty = true;
          write('entry', entry);
        };
        const onReset = () => {
          dirty = true;
          write('reset', {});
        };
        timeline.on('entry', onEntry);
        timeline.on('reset', onReset);
        const tick = setInterval(() => {
          if (dirty) {
            dirty = false;
            write('snapshot', extras.snapshot());
          } else {
            response.write(': keepalive\n\n');
          }
        }, 250);
        request.on('close', () => {
          clearInterval(tick);
          timeline.off('entry', onEntry);
          timeline.off('reset', onReset);
        });
        return;
      }
      if (url.pathname === '/_callsim/ping') return send(response, 200, { ok: true, restRequests: engine.restRequests });
      if (control && url.pathname.startsWith('/_callsim/')) {
        const rawControl = request.method === 'GET' || request.method === 'DELETE' ? '' : await readBody(request);
        let parsed: unknown = undefined;
        try {
          parsed = rawControl ? JSON.parse(rawControl) : undefined;
        } catch {
          return send(response, 400, { error: 'body must be JSON' });
        }
        const result = await control(request.method ?? 'GET', url.pathname.slice('/_callsim'.length), url.searchParams, parsed);
        if (result) return send(response, result.status, result.payload);
        return send(response, 404, { error: `unknown control route ${url.pathname}` });
      }
      if (!authorized(request, options)) throw new RestError(401, 20003, 'Authenticate');
      const raw = request.method === 'GET' || request.method === 'DELETE' ? '' : await readBody(request);
      const form = new URLSearchParams(raw);
      const query = url.searchParams;
      if (!url.pathname.startsWith(accountPrefix)) throw new RestError(404, 20404, `The requested resource ${url.pathname} was not found (callsim)`);
      const rest = url.pathname.slice(accountPrefix.length).split('/').slice(1).join('/').replace(/\.json$/, '');
      const [resource, id, sub, subId] = rest.split('/');
      const method = request.method;

      if (resource === 'Calls' && id && sub === 'Recordings') {
        engine.getCallOr404(id);
        if (!subId && method === 'POST') return send(response, 201, engine.recordings.json(engine.restCreateCallRecording(id, form)));
        if (!subId && method === 'GET') return send(response, 200, page('recordings', engine.recordings.forCall(id).map((rec) => engine.recordings.json(rec)), request));
        if (subId && method === 'POST') return send(response, 200, engine.recordings.json(engine.restUpdateRecording(subId, form)));
      }
      if (resource === 'Conferences' && id && sub === 'Recordings' && !subId) {
        const conf = engine.getConferenceOr404(id);
        if (method === 'GET') return send(response, 200, page('recordings', engine.recordings.forConference(conf.sid).map((rec) => engine.recordings.json(rec)), request));
      }
      if (resource === 'Recordings' && !id && method === 'GET') {
        const callSid = query.get('CallSid');
        const conferenceSid = query.get('ConferenceSid');
        const list = [...engine.recordings.items.values()].filter((rec) => (!callSid || rec.callSid === callSid) && (!conferenceSid || rec.conferenceSid === conferenceSid));
        return send(response, 200, page('recordings', list.map((rec) => engine.recordings.json(rec)), request));
      }
      if (resource === 'Recordings' && id && !sub) {
        const media = /^(RE[0-9a-f]+)\.(mp3|wav)$/.exec(id) ?? (/^(RE[0-9a-f]+)$/.test(id) && !url.pathname.endsWith('.json') ? [id, id, 'wav'] : null);
        const rec = engine.getRecordingOr404(media ? (media[1] as string) : id);
        if (method === 'DELETE') {
          engine.recordings.remove(rec);
          return send(response, 204);
        }
        if (method === 'GET' && media && !engine.recordings.isReady(rec)) throw new RestError(404, 20404, `The requested resource /Recordings/${rec.sid} was not found (media is still processing)`);
        if (method === 'GET' && media) {
          const file = engine.recordings.media(rec, media[2] as string);
          response.writeHead(200, { 'content-type': file.contentType, 'content-length': file.body.length });
          response.end(file.body);
          return;
        }
        if (method === 'GET') return send(response, 200, engine.recordings.json(rec));
      }
      if (resource === 'Calls' && !id && method === 'POST') return send(response, 201, engine.callJson(engine.restCreateCall(form)));
      if (resource === 'Calls' && id && method === 'GET') return send(response, 200, engine.callJson(engine.getCallOr404(id)));
      if (resource === 'Calls' && id && method === 'POST') return send(response, 200, engine.callJson(engine.restUpdateCall(id, form)));
      if (resource === 'Conferences' && !id && method === 'GET') return send(response, 200, page('conferences', engine.restListConferences(query).map((conf) => engine.conferenceJson(conf)), request));
      if (resource === 'Conferences' && id && !sub && method === 'GET') return send(response, 200, engine.conferenceJson(engine.getConferenceOr404(id)));
      if (resource === 'Conferences' && id && !sub && method === 'POST') return send(response, 200, engine.conferenceJson(engine.restUpdateConference(id, form)));
      if (resource === 'Conferences' && id && sub === 'Participants' && subId && method === 'POST') {
        const participant = engine.restUpdateParticipant(id, subId, form);
        return send(response, 200, { call_sid: participant.call.sid, conference_sid: id, hold: participant.hold, muted: participant.muted, end_conference_on_exit: participant.endOnExit });
      }
      if (resource === 'Conferences' && id && sub === 'Participants' && subId && method === 'DELETE') {
        engine.restRemoveParticipant(id, subId);
        return send(response, 204);
      }
      if (resource === 'IncomingPhoneNumbers' && !id && method === 'GET') {
        const wanted = query.get('PhoneNumber');
        const records = wanted ? [engine.numberRecord(wanted)] : [...engine.numbers.values()];
        return send(response, 200, page('incoming_phone_numbers', records.map((record) => engine.numberJson(record)), request));
      }
      if (resource === 'IncomingPhoneNumbers' && id && method === 'POST') {
        const record = engine.numberBySid(id);
        engine.checkRest('IncomingPhoneNumbers.update', form);
        if (form.has('VoiceUrl')) record.voiceUrl = form.get('VoiceUrl') || null;
        if (form.has('VoiceMethod')) record.voiceMethod = form.get('VoiceMethod') as string;
        if (form.has('SmsUrl')) record.smsUrl = form.get('SmsUrl') || null;
        timeline.record('rest', `IncomingPhoneNumbers.update ${record.phoneNumber} VoiceUrl=${record.voiceUrl}`);
        return send(response, 200, engine.numberJson(record));
      }
      timeline.record('rest', `unhandled ${method} ${url.pathname}`);
      throw new RestError(404, 20404, `The requested resource ${url.pathname} was not found (callsim)`);
    } catch (err) {
      if (err instanceof RestError) {
        return send(response, err.status, { code: err.code, message: err.message, more_info: `https://www.twilio.com/docs/errors/${err.code}`, status: err.status });
      }
      timeline.record('error', `REST ${request.method} ${request.url}: ${(err as Error).stack || (err as Error).message}`);
      return send(response, 500, { code: 20500, message: (err as Error).message, status: 500 });
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.host, () => resolve(server));
  });
}

export const addressOf = (server: http.Server): AddressInfo => server.address() as AddressInfo;
