import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { createVoiceIdleModule } from '../src/modules/voice-idle/index.js';
import { VoiceIdleController, type VoiceTransport } from '../src/modules/voice-idle/controller.js';
import { VoiceIdleSettings } from '../src/modules/voice-idle/settings.js';
import { SqliteStore } from '../src/storage/database.js';
import { createLogger } from '../src/core/logger.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function fixture(t: import('node:test').TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const joined: string[] = []; const logs: string[] = [];
  let active: string | null = null;
  const transport: VoiceTransport = {
    async connect(id, signal) { signal.throwIfAborted(); joined.push(id); active = id; },
    connected: (id) => active === id,
    disconnect() { active = null; },
  };
  const controller = new VoiceIdleController(transport, createLogger([], { log(line: string) { logs.push(line); } }), new AbortController().signal);
  t.after(() => controller.stop());
  return { controller, transport, joined, logs, loseConnection() { active = null; controller.changed(); } };
}

test('automatic mode rejoins after a kick with one debounced worker and clear cancels it', async (t) => {
  const f = fixture(t);
  f.controller.configure('a'); await setImmediate();
  assert.deepEqual(f.joined, ['a']);
  f.loseConnection(); f.controller.changed(); f.controller.changed(); await setImmediate();
  t.mock.timers.tick(4999); await setImmediate(); assert.equal(f.joined.length, 1);
  t.mock.timers.tick(1); await setImmediate(); assert.deepEqual(f.joined, ['a', 'a']);
  f.loseConnection(); await setImmediate();
  f.controller.configure(null); await setImmediate();
  t.mock.timers.tick(120000); await setImmediate();
  assert.equal(f.joined.length, 2);
});

test('connection failures retry at 5/10/20/40/60 seconds without event storms bypassing the delay', async (t) => {
  const f = fixture(t); let attempts = 0;
  f.transport.connect = async () => { attempts++; throw new Error('missing permission or deleted channel'); };
  f.controller.configure('a'); await setImmediate(); assert.equal(attempts, 1);
  for (const wait of [5000, 10000, 20000, 40000, 60000, 60000]) {
    f.controller.changed(); f.controller.changed();
    t.mock.timers.tick(wait - 1); await setImmediate();
    const before: number = attempts;
    t.mock.timers.tick(1); await setImmediate();
    assert.equal(attempts, before + 1);
  }
  await f.controller.stop();
  t.mock.timers.tick(120000); await setImmediate(); assert.equal(attempts, 7);
});

test('replacing the auto channel cancels an in-flight attempt before joining the new channel', async (t) => {
  const f = fixture(t); let live = 0, peak = 0;
  f.transport.connect = async (id, signal) => {
    ++live; peak = Math.max(peak, live); f.joined.push(id);
    try {
      if (id === 'a') await new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    } finally { --live; }
  };
  f.controller.configure('a'); await setImmediate();
  f.controller.configure('b'); await setImmediate();
  assert.deepEqual(f.joined, ['a', 'b']); assert.equal(peak, 1);
});

test('voice settings survive reopening and clear persists without touching other tables', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'louka-voice-'));
  const store = new SqliteStore(join(directory, 'voice.sqlite'), join(directory, 'backup'));
  t.after(async () => { await store.close(); rmSync(directory, { recursive: true, force: true }); });
  const settings = new VoiceIdleSettings(store);
  // Construction/registering must work without an open database for command deployment.
  const module = createVoiceIdleModule(store);
  module.register({ command() {}, afterCommand() {}, afterReset() {}, reportReset() {}, on() {} });
  store.open(); settings.setChannel('345678901234567890'); await store.close();
  store.open(); assert.equal(settings.state().channelId, '345678901234567890');
  assert.equal(settings.state().enabled, true);
  // Compatibility with settings saved by the former pause command; no pause API remains.
  store.db.prepare('UPDATE voice_idle_settings SET enabled = 0').run(); await store.close(); store.open();
  assert.deepEqual(settings.state(), { channelId: '345678901234567890', enabled: false });
  settings.setChannel('345678901234567890'); assert.equal(settings.state().enabled, true);
  settings.setChannel(null); await store.close(); store.open(); assert.equal(settings.state().channelId, null);
  assert.equal(settings.state().enabled, false);
});
