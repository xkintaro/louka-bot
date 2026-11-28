import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { WorkLimit } from '../src/core/work-limit.js';
import { download } from '../src/core/download.js';
import { acquireProcessLock } from '../src/core/process-lock.js';
import { LogTextCache } from '../src/modules/logging/reader.js';
import { createLogger } from '../src/core/logger.js';

test('bounded work transfers a slot, rejects overflow and removes canceled waiters', async () => {
  const limit = new WorkLimit(1, 1), signal = new AbortController(), queuedSignal = new AbortController();
  let release!: () => void, started = 0;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const first = limit.run(signal.signal, async () => { ++started; await hold; });
  const second = assert.rejects(limit.run(queuedSignal.signal, async () => { ++started; }));
  await assert.rejects(limit.run(signal.signal, async () => {}), /kuyruğu dolu/);
  queuedSignal.abort(); await second;
  const replacement = limit.run(signal.signal, async () => { ++started; });
  release(); await Promise.all([first, replacement]);
  assert.equal(started, 2);
  await assert.rejects(limit.run(signal.signal, async () => { throw new Error('test'); }));
  await limit.run(signal.signal, async () => { ++started; });
  assert.equal(started, 3);
});

test('downloads enforce declared and streamed byte limits and cancel readers', async t => {
  let canceled = 0;
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(5)); }, cancel() { ++canceled; },
  })));
  await assert.rejects(download('https://cdn.discordapp.com/test', new AbortController().signal, 4, 'bounded'), /bounded/);
  assert.equal(canceled, 1);
  t.mock.method(globalThis, 'fetch', async () => new Response(new Uint8Array(1), { headers: { 'content-length': '9' } }));
  await assert.rejects(download('https://cdn.discordapp.com/test', new AbortController().signal, 4, 'bounded'), /bounded/);
  t.mock.method(globalThis, 'fetch', async (_url: unknown, options?: RequestInit) => {
    assert.equal(options?.redirect, 'error');
    return new Response(new Uint8Array([1, 2]));
  });
  assert.deepEqual([...await download('https://cdn.discordapp.com/test', new AbortController().signal, 4, 'bounded')], [1, 2]);
});

test('reader cache shares first reads, bounds admission and recovers after failures', async () => {
  const cache = new LogTextCache(); let runs = 0, release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const action = async () => { ++runs; await hold; return 'bounded'; };
  const first = cache.load('a', action), shared = cache.load('a', action);
  assert.equal(first, shared);
  const others = Array.from({ length: 15 }, (_, i) => cache.load(String(i), action));
  await assert.rejects(cache.load('overflow', action), /kuyruğu dolu/);
  assert.equal(runs, 4);
  release(); await Promise.all([first, shared, ...others]);
  assert.equal(runs, 16); assert.equal(cache.get('a'), 'bounded');
  await assert.rejects(cache.load('failed', async () => { throw new Error('test'); }));
  assert.equal(await cache.load('failed', async () => 'recovered'), 'recovered');
});

test('OS lock rejects a second owner, releases without PID files and is idempotent', async () => {
  const identity = randomUUID(), release = await acquireProcessLock(identity);
  try { await assert.rejects(acquireProcessLock(identity), /süreç/); }
  finally { await release(); await release(); }
  const second = await acquireProcessLock(identity); await second();
});

test('logger sends warnings/errors to their streams and still supports a single test sink', async () => {
  const stdout: string[] = [], stderr: string[] = [];
  const logger = createLogger(['private'], { log(line: string) { stdout.push(line); },
    warn(line: string) { stderr.push(line); }, error(line: string) { stderr.push(line); } });
  logger.info('info'); logger.warn('private'); logger.error('error');
  assert.equal(stdout.length, 1); assert.equal(stderr.length, 2);
  assert.equal(JSON.parse(stderr[0]!).message, '[REDACTED]');
  await setImmediate();
});
