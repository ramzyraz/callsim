import { afterEach, describe, expect, it } from 'vitest';
import { StubServer, VirtualClock } from '../src/index.js';

describe('VirtualClock', () => {
  it('fires timers in order only when time is advanced', async () => {
    const clock = new VirtualClock(1000);
    const fired: string[] = [];
    clock.setTimeout(() => fired.push('b'), 200);
    clock.setTimeout(() => fired.push('a'), 100);
    const cancelled = clock.setTimeout(() => fired.push('x'), 150);
    clock.clearTimeout(cancelled);
    expect(fired).toEqual([]);
    await clock.advance(99);
    expect(fired).toEqual([]);
    await clock.advance(1);
    expect(fired).toEqual(['a']);
    await clock.advance(500);
    expect(fired).toEqual(['a', 'b']);
    expect(clock.now()).toBe(1600);
  });

  it('runs timers scheduled by other timers inside the same advance', async () => {
    const clock = new VirtualClock(0);
    const fired: number[] = [];
    clock.setTimeout(() => {
      fired.push(clock.now());
      clock.setTimeout(() => fired.push(clock.now()), 50);
    }, 100);
    await clock.advance(200);
    expect(fired).toEqual([100, 150]);
  });
});

describe('StubServer', () => {
  const stub = new StubServer('notes');
  afterEach(async () => {
    await stub.stop();
    stub.reset();
  });

  it('serves routes with params, records requests and counts hits', async () => {
    await stub.start();
    const route = stub.on('GET', '/api/v1/notes/:id', (request) => ({ body: { id: request.params.id, key: request.headers['x-api-key'] } }));
    const response = await fetch(`${stub.url}/api/v1/notes/42?x=1`, { headers: { 'x-api-key': 'k' } });
    expect(await response.json()).toEqual({ id: '42', key: 'k' });
    expect(route.hits).toBe(1);
    expect(stub.requestsFor('GET')[0].query.get('x')).toBe('1');
    expect((await fetch(`${stub.url}/missing`)).status).toBe(404);
  });

  it('injects status, delay and drop faults, limited by times', async () => {
    await stub.start();
    stub.on('GET', '/ok', { body: { ok: true } });
    stub.injectFault({ type: 'status', status: 503 }, { pathIncludes: '/ok' }, 1);
    expect((await fetch(`${stub.url}/ok`)).status).toBe(503);
    expect((await fetch(`${stub.url}/ok`)).status).toBe(200);
    stub.injectFault({ type: 'delay', ms: 120 }, undefined, 1);
    const started = Date.now();
    await fetch(`${stub.url}/ok`);
    expect(Date.now() - started).toBeGreaterThanOrEqual(110);
    stub.injectFault({ type: 'drop' }, undefined, 1);
    await expect(fetch(`${stub.url}/ok`)).rejects.toThrow();
  });

  it('parses JSON bodies and supports per-route latency', async () => {
    await stub.start();
    stub.on('POST', '/echo', (request) => ({ body: request.body, delayMs: 30 }));
    const response = await fetch(`${stub.url}/echo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ a: 1 }) });
    expect(await response.json()).toEqual({ a: 1 });
  });
});
