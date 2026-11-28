import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { createRequire } from 'node:module';
import { SimpleShardingStrategy } from '@discordjs/ws';
import { createApp } from '../src/app.js';
import { readConfig } from '../src/config.js';
import { createLogger } from '../src/core/logger.js';
import { abortableGatewayStrategy } from '../src/core/gateway-strategy.js';

// discord.js uses the CJS SDK manager. Its real lifecycle remains in these tests.
const { WebSocketManager } = createRequire(import.meta.url)('@discordjs/ws') as typeof import('@discordjs/ws');

function gate() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}

function fixture(t: TestContext) {
  const token = Buffer.from('111111111111111111').toString('base64') + '.fake.fake';
  const app = createApp(readConfig({ DISCORD_TOKEN: token, DISCORD_GUILD_ID: '111111111111111111', DATABASE_PATH: ':memory:' }), [], createLogger([], { log() {} }));
  const state = { connected: false, resources: false, destroys: 0, connects: 0, spawned: [] as number[][] };
  t.mock.method(WebSocketManager.prototype, 'fetchGatewayInformation', async () => ({
    url: 'wss://synthetic.invalid', shards: 1,
    session_start_limit: { total: 1000, remaining: 1000, reset_after: 1000, max_concurrency: 1 },
  }));
  t.mock.method(SimpleShardingStrategy.prototype, 'spawn', async (ids: number[]) => { state.spawned.push(ids); state.resources = true; });
  t.mock.method(SimpleShardingStrategy.prototype, 'connect', async () => { ++state.connects; state.connected = true; });
  t.mock.method(SimpleShardingStrategy.prototype, 'destroy', async () => { ++state.destroys; state.resources = false; state.connected = false; });
  return { app, state };
}

test('Gateway startup cannot spawn or connect after stop while gateway discovery is pending', async t => {
  const { app, state } = fixture(t), entered = gate(), blocked = gate();
  t.mock.method(WebSocketManager.prototype, 'fetchGatewayInformation', async () => {
    entered.release(); await blocked.promise;
    return { url: 'wss://synthetic.invalid', shards: 1,
      session_start_limit: { total: 1000, remaining: 1000, reset_after: 1000, max_concurrency: 1 } };
  });
  const starting = assert.rejects(app.start()); await entered.promise;
  await app.stop(); await starting;
  assert.equal(state.destroys, 1);
  blocked.release(); await setImmediate(); await setImmediate();
  assert.deepEqual(state.spawned, []); assert.equal(state.connects, 0);
  assert.equal(state.connected, false); assert.equal(state.destroys, 2);
});

test('normal Gateway startup still spawns and connects through the SDK managers before cleanup', async t => {
  const { app, state } = fixture(t);
  await app.start();
  assert.deepEqual(state.spawned, [[0]]); assert.equal(state.connects, 1); assert.equal(state.connected, true);
  await app.stop(); await app.stop();
  assert.equal(state.connected, false); assert.equal(state.resources, false); assert.equal(state.destroys, 2);
});

test('a spawn completing after stop cleans its late resources and never connects', async t => {
  const { app, state } = fixture(t), entered = gate(), blocked = gate();
  t.mock.method(SimpleShardingStrategy.prototype, 'spawn', async (ids: number[]) => {
    state.spawned.push(ids); entered.release(); await blocked.promise; state.resources = true;
  });
  const starting = assert.rejects(app.start()); await entered.promise;
  await app.stop(); await starting;
  assert.equal(state.destroys, 2); assert.equal(state.resources, false);
  blocked.release(); await setImmediate(); await setImmediate();
  assert.equal(state.resources, false); assert.equal(state.connects, 0); assert.equal(state.destroys, 3);
});

test('a connection completing after stop is cleaned without relying on Client.destroy idempotence', async t => {
  const { app, state } = fixture(t), entered = gate(), blocked = gate();
  t.mock.method(SimpleShardingStrategy.prototype, 'connect', async () => {
    ++state.connects; entered.release(); await blocked.promise; state.connected = true;
  });
  const starting = assert.rejects(app.start()); await entered.promise;
  await app.stop(); await starting;
  assert.equal(state.destroys, 2);
  blocked.release(); await setImmediate(); await setImmediate();
  assert.equal(state.connected, false); assert.equal(state.resources, false); assert.equal(state.destroys, 3);
});

test('aborting connection creation still permits the voice-leave payload used during shutdown', async () => {
  const abort = new AbortController(); let sent = 0;
  const strategy = abortableGatewayStrategy({
    async spawn() {}, async connect() {}, async destroy() {}, async fetchStatus() { throw new Error('unused status lookup'); },
    async send() { ++sent; },
  }, abort.signal);
  abort.abort();
  await strategy.send(0, { op: 4, d: { guild_id: '111111111111111111', channel_id: null, self_mute: true, self_deaf: true } });
  assert.equal(sent, 1);
  await assert.rejects(async () => strategy.spawn([0]));
  await assert.rejects(async () => strategy.connect());
});
