import test from 'node:test';
import assert from 'node:assert/strict';
import { isTransientNetworkError } from '../src/core/network-errors.js';

test('transport errors include SDK timeouts, nested fetch causes and aggregate failures', () => {
  const failures = [
    { name: 'AbortError' }, { name: 'TimeoutError' }, { status: 429 }, { status: 503 },
    { code: 'ENOTFOUND' }, { code: 'ECONNRESET' }, { code: 'UND_ERR_BODY_TIMEOUT' },
    new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }),
    new AggregateError([new Error('unrelated'), { cause: { code: 'ETIMEDOUT' } }]),
  ];
  for (const failure of failures) assert.equal(isTransientNetworkError(failure), true);
});

test('permanent HTTP and Discord errors do not trigger transport retries', () => {
  const failures = [null, 'ECONNRESET', new Error('unexpected'), { status: 400 }, { status: 403 },
    { status: 404 }, { code: 10008 }, { code: 50013 }, { status: 900 },
    { status: 403, cause: { code: 'ECONNRESET' } }];
  for (const failure of failures) assert.equal(isTransientNetworkError(failure), false);
});

test('error inspection terminates on cyclic or excessively nested causes', () => {
  const cycle: { cause?: unknown } = {}; cycle.cause = cycle;
  assert.equal(isTransientNetworkError(cycle), false);
  const deep = { cause: { cause: { cause: { cause: { code: 'ECONNRESET' } } } } };
  assert.equal(isTransientNetworkError(deep), false);
  assert.equal(isTransientNetworkError({ cause: { cause: { cause: { code: 'ECONNRESET' } } } }), true);
});
