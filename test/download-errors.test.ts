import test from 'node:test';
import assert from 'node:assert/strict';
import { download } from '../src/core/download.js';
import { UserError } from '../src/core/contracts.js';

test('unsuccessful downloads cancel the response body before rejecting', async t => {
  let canceled = false;
  const body = new ReadableStream<Uint8Array>({ cancel() { canceled = true; } });
  t.mock.method(globalThis, 'fetch', async () => new Response(body, { status: 503 }));
  await assert.rejects(download('https://example.test/image', new AbortController().signal, 1024, 'download failed'),
    (error: unknown) => error instanceof UserError && error.message === 'download failed');
  assert.equal(canceled, true);
});

test('body cancellation failure preserves the download error', async t => {
  const body = new ReadableStream<Uint8Array>({ cancel() { throw new Error('cancel failed'); } });
  t.mock.method(globalThis, 'fetch', async () => new Response(body, { status: 500 }));
  await assert.rejects(download('https://example.test/image', new AbortController().signal, 1024, 'download failed'),
    (error: unknown) => error instanceof UserError && error.message === 'download failed');
});

test('missing download body returns the expected error', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 204 }));
  await assert.rejects(download('https://example.test/image', new AbortController().signal, 1024, 'download failed'),
    (error: unknown) => error instanceof UserError && error.message === 'download failed');
});

test('fetch timeout propagates and receives the caller signal', async t => {
  const abort = new AbortController(), timeout = new DOMException('timed out', 'TimeoutError');
  let receivedSignal: AbortSignal | null | undefined;
  t.mock.method(globalThis, 'fetch', async (_url: unknown, options?: RequestInit) => {
    receivedSignal = options?.signal;
    throw timeout;
  });
  await assert.rejects(download('https://example.test/image', abort.signal, 1024, 'download failed'), error => error === timeout);
  assert.equal(receivedSignal, abort.signal);
});
