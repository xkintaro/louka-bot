import test from 'node:test';
import { plainMessage } from './plain-message.js';
import assert from 'node:assert/strict';
import { Client, Events, type ClientEvents, type Message } from 'discord.js';
import { setImmediate } from 'node:timers/promises';
import { Registry } from '../src/core/registry.js';
import { TaskGroup } from '../src/core/tasks.js';
import { createLogger } from '../src/core/logger.js';
import { GameReplies } from '../src/modules/game-replies.js';
import { SqliteStore } from '../src/storage/database.js';
import { createCountingModule } from '../src/modules/counting/index.js';
import { CountingService } from '../src/modules/counting/service.js';
import { GameStatsService } from '../src/modules/game-stats.js';

function gate() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}

test('initial reactions reserve bounded capacity before admission and reconnect cannot duplicate queued messages', async () => {
  const replies = new GameReplies(), registry = new Registry();
  replies.register(registry);
  let warnings = 0, active = 0, peak = 0;
  const logger = createLogger([], { log() { ++warnings; } });
  const context = { client: new Client({ intents: [] }), guildId: 'guild', logger, signal: new AbortController().signal };
  const tasks = new TaskGroup(logger), detach = registry.bind(context, tasks), blocked = gate();
  const sent: string[] = [];
  const message = (id: string) => ({ id, channelId: 'channel', async react() {
    ++active; peak = Math.max(peak, active); sent.push(id);
    try { await blocked.promise; } finally { --active; }
  } }) as unknown as Message;
  try {
    const work = Array.from({ length: 64 }, (_, i) => replies.react(message(String(i)), '✅', context, 'Failed'));
    await setImmediate();
    assert.equal(sent.length, 4);
    await replies.react(message('overflow'), '✅', context, 'Failed');
    await replies.react(message('4'), '✅', context, 'Failed');
    assert.equal(warnings, 1);
    for (let i = 0; i < 3; ++i) context.client.emit(Events.ShardResume, 0, 0);
    await tasks.drain();
    blocked.release(); await Promise.all(work);
    assert.equal(sent.length, 64); assert.equal(new Set(sent).size, 64); assert.equal(peak, 4);
  } finally { blocked.release(); detach(); await replies.stop(); }
});

test('initial reactions and timeout retries share the same four active network slots', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const replies = new GameReplies(), blocked = gate(), logger = createLogger([], { log() {} });
  const context = { client: new Client({ intents: [] }), guildId: 'guild', logger, signal: new AbortController().signal };
  let active = 0, peak = 0;
  const calls = new Map<string, number>();
  const message = (id: string, failInitially: boolean) => ({ id, channelId: 'channel', async react() {
    ++active; peak = Math.max(peak, active);
    const count = (calls.get(id) ?? 0) + 1; calls.set(id, count);
    try {
      if (failInitially && count === 1) throw { code: 'ETIMEDOUT' };
      await blocked.promise;
    } finally { --active; }
  } }) as unknown as Message;
  try {
    await Promise.all(Array.from({ length: 4 }, (_, i) => replies.react(message(`retry-${i}`, true), '✅', context, 'Failed')));
    const initial = Array.from({ length: 4 }, (_, i) => replies.react(message(`initial-${i}`, false), '✅', context, 'Failed'));
    await setImmediate(); assert.equal(active, 4);
    t.mock.timers.tick(1000); await setImmediate();
    for (let i = 0; i < 4; ++i) assert.equal(calls.get(`retry-${i}`), 1);
    blocked.release(); await Promise.all(initial); await setImmediate();
    for (let i = 0; i < 4; ++i) assert.equal(calls.get(`retry-${i}`), 2);
    assert.equal(peak, 4);
  } finally { blocked.release(); await replies.stop(); }
});

test('thirty-seven accepted counting moves all receive checkmarks after a blocked reaction burst', async t => {
  const store = new SqliteStore(':memory:', '.'); store.open();
  const game = new CountingService(store); game.setChannel('channel');
  const module = createCountingModule(store), registry = new Registry(); module.register(registry);
  const context = { client: new Client({ intents: [] }), guildId: 'guild',
    logger: createLogger([], { log() {} }), signal: new AbortController().signal };
  const tasks = new TaskGroup(context.logger), detach = registry.bind(context, tasks), blocked = gate();
  t.after(async () => { blocked.release(); detach(); await module.stop?.(); await store.close(); });
  const users = ['111111111111111111', '222222222222222222'];
  const sent: string[] = [];
  for (let i = 0; i < 37; ++i) {
    context.client.emit(Events.MessageCreate, { ...plainMessage, id: String(100 + i), guildId: 'guild', channelId: 'channel',
      content: String(i + 1), author: { id: users[i % 2], bot: false },
      async react(emoji: string) { sent.push(emoji); await blocked.promise; },
      async reply() { throw new Error('accepted moves must not send rejection text'); },
    } as unknown as ClientEvents[Events.MessageCreate][0]);
  }
  await setImmediate();
  assert.equal(game.state().last_number, '37'); assert.equal(sent.length, 4);
  blocked.release(); await tasks.drain();
  assert.equal(sent.length, 37); assert.ok(sent.every(emoji => emoji === '✅'));
  const stats = new GameStatsService(store);
  assert.equal(stats.get(users[0]!).countingMoves + stats.get(users[1]!).countingMoves, 37);
});
