import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Client, type MessageCreateOptions } from 'discord.js';
import { SqliteStore } from '../src/storage/database.js';
import { LoggingSettings } from '../src/modules/logging/settings.js';
import { AuditLogService } from '../src/modules/logging/service.js';
import { record } from '../src/modules/logging/record.js';
import { createLogger } from '../src/core/logger.js';
import type { ExecutionContext } from '../src/core/contracts.js';

function fixture(t: TestContext, failure: unknown, alwaysFail = false) {
  const store = new SqliteStore(':memory:', '.'); store.open();
  const settings = new LoggingSettings(store), audit = new AuditLogService(settings), client = new Client({ intents: [] });
  settings.setChannel('333333333333333333');
  const abort = new AbortController(), attempts: MessageCreateOptions[] = [];
  const context: ExecutionContext = { client, guildId: 'guild', signal: abort.signal, logger: createLogger([], { log() {} }) };
  const channel = { type: 0, guildId: 'guild', guild: { members: { async fetchMe() { return {}; } } },
    permissionsFor: () => ({ has: () => true }), async send(payload: MessageCreateOptions) {
      attempts.push(payload);
      if (alwaysFail || attempts.length === 1) throw failure;
    } };
  t.mock.method(client.channels, 'fetch', async () => channel as never);
  t.after(async () => { await audit.stop(); await store.close(); });
  return { audit, context, attempts, abort };
}

for (const [name, failure] of [
  ['SDK AbortError', Object.assign(new Error('timeout'), { name: 'AbortError' })],
  ['fetch cause', new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } })],
  ['aggregate DNS failure', new AggregateError([{ code: 'ENOTFOUND' }])],
] as const) {
  test(`audit recovers from ${name} using the same nonce`, async t => {
    const f = fixture(t, failure);
    await f.audit.publish(f.context, record('Synthetic', 0));
    assert.equal(f.attempts.length, 2);
    assert.ok(f.attempts[0]!.nonce);
    assert.equal(f.attempts[0]!.nonce, f.attempts[1]!.nonce);
    assert.equal(f.attempts[0]!.enforceNonce, true); assert.equal(f.attempts[1]!.enforceNonce, true);
    assert.equal(f.audit.status().dropped, 0); assert.ok(f.audit.status().lastSuccess);
  });
}

test('audit retry budget remains one additional attempt', async t => {
  const f = fixture(t, { code: 'ETIMEDOUT' }, true);
  await f.audit.publish(f.context, record('Synthetic', 0));
  assert.equal(f.attempts.length, 2); assert.equal(f.audit.status().dropped, 1);
});

for (const failure of [{ status: 403, code: 50013 }, { status: 404, code: 10003 }]) {
  test(`permanent HTTP ${failure.status} failures are not retried`, async t => {
    const f = fixture(t, failure);
    await f.audit.publish(f.context, record('Synthetic', 0));
    assert.equal(f.attempts.length, 1); assert.equal(f.audit.status().dropped, 1);
  });
}
