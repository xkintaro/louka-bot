import test from 'node:test';
import assert from 'node:assert/strict';
import { Client, Events, type Message } from 'discord.js';
import { GameReplies, isOffTopic } from '../src/modules/game-replies.js';
import { createLogger } from '../src/core/logger.js';
import { plainMessage } from './plain-message.js';
import { setImmediate } from 'node:timers/promises';
import { Registry } from '../src/core/registry.js';
import { TaskGroup } from '../src/core/tasks.js';

test('game replies delete only the bot response five seconds after it is sent', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const replies = new GameReplies();
  let deleted = 0, originalDeleted = 0;
  const message = {
    delete: async () => { originalDeleted++; },
    reply: async () => ({ delete: async () => { deleted++; } }),
  } as unknown as Message;
  await replies.send(message, 'Sıradaki sayı: **2**.', createLogger([], { log() {} }));
  t.mock.timers.tick(4999);
  await Promise.resolve(); assert.equal(deleted, 0);
  t.mock.timers.tick(1);
  await replies.stop();
  assert.equal(deleted, 1);
  assert.equal(originalDeleted, 0);
});

test('a rejected player move is deleted ten seconds after it is discarded', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const replies = new GameReplies();
  let deleted = 0;
  replies.discard({ delete: async () => { deleted++; } } as unknown as Message, createLogger([], { log() {} }));
  t.mock.timers.tick(9999);
  await Promise.resolve(); assert.equal(deleted, 0);
  t.mock.timers.tick(1);
  await replies.stop();
  assert.equal(deleted, 1);
});

test('a stray message and the bot warning are both deleted five seconds later', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const replies = new GameReplies();
  let strayDeleted = 0, warningDeleted = 0; const warnings: string[] = [];
  const message = { delete: async () => { strayDeleted++; },
    reply: async (reply: { content: string }) => { warnings.push(reply.content); return { delete: async () => { warningDeleted++; } }; } } as unknown as Message;
  await replies.stray(message, new AbortController().signal, createLogger([], { log() {} }));
  assert.deepEqual(warnings, ['Bu kanal oyun için ayrılmış.']);
  t.mock.timers.tick(4999); await Promise.resolve();
  assert.equal(strayDeleted + warningDeleted, 0);
  t.mock.timers.tick(1); await replies.stop();
  assert.equal(strayDeleted, 1); assert.equal(warningDeleted, 1);
});

test('only game moves from people are on topic and the bot own messages are left alone', () => {
  const base = { ...plainMessage, author: { id: 'person', bot: false }, content: '5' };
  const check = (override: object, self = 'self') => isOffTopic({ ...base, ...override } as unknown as Message, self);
  assert.equal(check({}), false);
  assert.equal(check({ author: { id: 'other', bot: true } }), true);
  assert.equal(check({ webhookId: 'hook' }), true);
  assert.equal(check({ attachments: { size: 1 } }), true);
  assert.equal(check({ stickers: { size: 1 } }), true);
  assert.equal(check({ embeds: [{}] }), true);
  assert.equal(check({ content: '  ' }), true);
  assert.equal(check({ author: { id: 'self', bot: true }, content: 'Bu kanal oyun için ayrılmış.' }), false);
});

test('reply deletion errors are contained and shutdown removes outstanding replies once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const logs: string[] = [];
  const logger = createLogger([], { log(line) { logs.push(String(line)); } });
  const replies = new GameReplies();
  const message = (code: number) => ({ reply: async () => ({ delete: async () => { throw { code }; } }) }) as unknown as Message;
  await replies.send(message(10008), 'Zaten silinmiş.', logger);
  t.mock.timers.tick(5000); await replies.stop();
  assert.equal(logs.length, 0);
  await replies.send(message(50013), 'İzin hatası.', logger);
  t.mock.timers.tick(5000); await replies.stop();
  assert.equal(logs.length, 1);
  let deleted = 0;
  await replies.send({ reply: async () => ({ delete: async () => { deleted++; } }) } as unknown as Message, 'Geçici yanıt.', logger);
  await replies.stop();
  assert.equal(deleted, 1);
  t.mock.timers.tick(5000); await Promise.resolve();
  assert.equal(deleted, 1);
});

test('temporary replies reserve capacity before sending and never accumulate more than 256 timers', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const replies = new GameReplies(); let sent = 0, warnings = 0;
  const logger = createLogger([], { log() { ++warnings; } });
  const message = { async reply() { ++sent; return { async delete() {} }; } } as unknown as Message;
  await Promise.all(Array.from({ length: 260 }, () => replies.send(message, 'Test', logger)));
  assert.equal(sent, 256); assert.equal(warnings, 4);
  await replies.stop();
});

test('temporary reaction failures retry the original message and stop after success', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const replies = new GameReplies(), abort = new AbortController();
  const logger = createLogger([], { log() {} });
  const context = { client: new Client({ intents: [] }), guildId: 'guild', logger, signal: abort.signal };
  const sent: string[] = [];
  const message = { id: '100', channelId: 'channel', async react(emoji: string) {
    sent.push(emoji);
    if (sent.length === 1) throw new TypeError('fetch failed', { cause: new AggregateError([{ code: 'ECONNRESET' }]) });
  } } as unknown as Message;
  await replies.react(message, '✅', context, 'Failed');
  assert.deepEqual(sent, ['✅']);
  t.mock.timers.tick(999); await setImmediate(); assert.equal(sent.length, 1);
  t.mock.timers.tick(1); await setImmediate(); assert.deepEqual(sent, ['✅', '✅']);
  t.mock.timers.tick(300_000); await setImmediate(); assert.equal(sent.length, 2);
  await replies.stop();
});

test('reconnect wakes pending reactions and permission or deleted-message errors are terminal', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const replies = new GameReplies(), registry = new Registry(); replies.register(registry);
  const logger = createLogger([], { log() {} });
  const context = { client: new Client({ intents: [] }), guildId: 'guild', logger, signal: new AbortController().signal };
  const tasks = new TaskGroup(logger), detach = registry.bind(context, tasks);
  let attempts = 0;
  const message = { id: '100', channelId: 'channel', async react() { if (++attempts === 1) throw { status: 503 }; } } as unknown as Message;
  await replies.react(message, '✅', context, 'Failed');
  context.client.emit(Events.ShardResume, 0, 0); await tasks.drain();
  t.mock.timers.tick(0); await setImmediate(); assert.equal(attempts, 2);
  for (const code of [50013, 10008]) {
    let calls = 0;
    await replies.react({ ...message, id: String(code), async react() { ++calls; throw { code }; } }, '✅', context, 'Failed');
    t.mock.timers.tick(60_000); await setImmediate(); assert.equal(calls, 1);
  }
  for (const name of ['AbortError', 'TimeoutError']) {
    let calls = 0;
    await replies.react({ ...message, id: name, async react() { if (++calls === 1) throw Object.assign(new Error('timeout'), { name }); } } as unknown as Message, '✅', context, 'Failed');
    t.mock.timers.tick(1000); await setImmediate(); assert.equal(calls, 2);
  }
  detach(); await replies.stop();
});

test('reaction recovery is bounded and expires or is canceled on shutdown', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const replies = new GameReplies(), logger = createLogger([], { log() {} });
  const context = { client: new Client({ intents: [] }), guildId: 'guild', logger, signal: new AbortController().signal };
  let calls = 0;
  for (let i = 0; i < 65; ++i) {
    await replies.react({ id: String(i), channelId: 'channel', async react() { ++calls; throw { code: 'ETIMEDOUT' }; } } as unknown as Message, '✅', context, 'Failed');
  }
  assert.equal(calls, 64);
  t.mock.timers.tick(300_000); await setImmediate(); assert.equal(calls, 64);
  await replies.react({ id: 'new', channelId: 'channel', async react() { ++calls; throw { code: 'ETIMEDOUT' }; } } as unknown as Message, '✅', context, 'Failed');
  assert.equal(calls, 65);
  await replies.stop(); t.mock.timers.tick(60_000); await setImmediate(); assert.equal(calls, 65);
});
