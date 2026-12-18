import { plainMessage } from './plain-message.js';
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, Collection, Events, type ClientEvents, type ChatInputCommandInteraction } from 'discord.js';
import { SqliteStore } from '../src/storage/database.js';
import { WordChainService } from '../src/modules/word-chain/service.js';
import { loadDictionary, normalizeWord, parseDictionary } from '../src/modules/word-chain/dictionary.js';
import { createWordChainModule } from '../src/modules/word-chain/index.js';
import { createCountingModule } from '../src/modules/counting/index.js';
import { Registry } from '../src/core/registry.js';
import { TaskGroup } from '../src/core/tasks.js';
import { createLogger } from '../src/core/logger.js';
import { bindResetButtons } from './reset-helpers.js';
import { setImmediate } from 'node:timers/promises';
import { GameStatsService } from '../src/modules/game-stats.js';

const a = '111111111111111111', b = '222222222222222222';

test('accepted word survives a reaction timeout and reconnect restores its original checkmark once', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const { store, game } = setup(t);
  const module = createWordChainModule(store), registry = new Registry(); module.register(registry);
  const client = new Client({ intents: [] }), logger = createLogger([], { log() {} });
  const context = { client, guildId: 'guild', logger, signal: new AbortController().signal };
  const tasks = new TaskGroup(logger), detach = registry.bind(context, tasks);
  t.after(async () => { detach(); await module.stop?.(); });
  let online = false, originalAttempts = 0;
  const successful: string[] = [], warnings: string[] = [];
  const original = { ...plainMessage, id: '100', guildId: 'guild', channelId: 'channel', content: 'elma', author: { id: a, bot: false },
    async react(emoji: string) { ++originalAttempts; if (!online) throw { code: 'ECONNRESET' }; successful.push(emoji); },
    async reply() { throw new Error('accepted word must not produce a text reply'); },
  };
  client.emit(Events.MessageCreate, original as unknown as ClientEvents[Events.MessageCreate][0]);
  await tasks.drain(); assert.equal(game.state().last_word, 'elma'); assert.deepEqual(successful, []);
  online = true;
  client.emit(Events.MessageCreate, { ...original, id: '101', async react() {},
    async reply(data: { content: string }) { warnings.push(data.content); return { async delete() {} }; },
  } as unknown as ClientEvents[Events.MessageCreate][0]);
  await tasks.drain(); assert.deepEqual(warnings, ['Başka bir oyuncuyu bekle.']);
  client.emit(Events.ShardResume, 0, 0); await tasks.drain();
  t.mock.timers.tick(0); await setImmediate();
  assert.equal(originalAttempts, 2); assert.deepEqual(successful, ['✅']);
  assert.equal(game.totalWords(), 1); assert.equal(new GameStatsService(store).get(a).wordChainMoves, 1);
});
function setup(t: TestContext) {
  const store = new SqliteStore(':memory:', '.'); store.open();
  t.after(() => store.close());
  const game = new WordChainService(store); game.setChannel('channel');
  const play = (content: string, userId = a, messageId = '100') => game.play({ channelId: 'channel', userId, messageId, content });
  return { store, game, play };
}

test('dictionary preserves Turkish casing and circumflexes and filters non-word entries', () => {
  assert.equal(normalizeWord(' IŞIK '), 'ışık');
  assert.equal(normalizeWord('İNCİR'), 'incir');
  assert.equal(normalizeWord('KA\u0302R'), 'kâr');
  for (const content of ['iki kelime', "Ankara'ya", 'word', 'a-b', '123', '💬', 'x', 'a'.repeat(101)]) {
    assert.equal(normalizeWord(content), null);
  }
  assert.deepEqual([...parseDictionary('elma\nelma [P:Adj]\nAnkara\nabc [P:Abbr]\nözel [P:Prop]\n# yorum\neski [A:Ext]\nçok kelime')], ['elma']);
  const words = loadDictionary();
  assert.ok(words.size > 10000);
  for (const word of ['elma', 'armut', 'ışık', 'ırmak', 'çığ', 'dağ', 'göl']) assert.ok(words.has(word), word);
  for (const word of ['ankara', 'istanbul', 'tbmm', 'uydurmacaabc', 'yargıtay']) assert.ok(!words.has(word), word);
});

test('first word is free; wrong letter, format, dictionary and consecutive player preserve state', (t) => {
  const { game, play, store } = setup(t);
  assert.deepEqual(play(' ELMA '), { kind: 'accepted', word: 'elma' });
  const before = game.state();
  assert.deepEqual(play('armut', a, '101'), { kind: 'rejected', reason: 'turn' });
  let messageId = 102;
  for (const [word, reason] of [['kalem', 'letter'], ['armut!', 'format'], ['ankara', 'dictionary'], ['asdfgh', 'dictionary']]) {
    assert.deepEqual(play(word!, b, String(messageId++)), { kind: 'rejected', reason });
    assert.deepEqual(game.state(), before);
  }
  assert.equal(play('armut', b, String(messageId)).kind, 'accepted');
  assert.equal(store.db.prepare('SELECT * FROM word_chain_moves').all().length, 2);
});

test('ğ requires g and used normalized words remain blocked until reset', (t) => {
  const { game, play } = setup(t);
  assert.equal(play('çığ').kind, 'accepted');
  assert.equal(play('göl', b, '101').kind, 'accepted');
  game.reset('200');
  play('elma', a, '201'); play('armut', b, '202'); play('tarla', a, '203');
  assert.deepEqual(play('ARMUT', b, '204'), { kind: 'rejected', reason: 'used' });
  assert.equal(game.state().last_word, 'tarla');
  game.reset('300');
  assert.equal(play('ARMUT', b, '301').kind, 'accepted');
});

test('duplicate/late events, pause and channel changes preserve the chain', (t) => {
  const { game, play } = setup(t);
  play('elma');
  assert.equal(play('elma').kind, 'ignored');
  assert.equal(play('armut', b, '99').kind, 'ignored');
  game.setChannel(null);
  assert.equal(play('armut', b, '101').kind, 'ignored');
  game.setChannel('other');
  assert.equal(play('armut', b, '102').kind, 'ignored');
  assert.equal(game.play({ channelId: 'other', userId: b, content: 'armut', messageId: '103' }).kind, 'accepted');
});

test('competing valid words accept exactly one next move', async (t) => {
  const { play, store } = setup(t); play('elma');
  const results = await Promise.all(['armut', 'araba'].map((word, i) => Promise.resolve().then(() => play(word, b, String(101 + i)))));
  assert.equal(results.filter((result) => result.kind === 'accepted').length, 1);
  assert.equal(store.db.prepare('SELECT * FROM word_chain_moves').all().length, 2);
});

test('failed moves and failed resets roll back state, users and history atomically', (t) => {
  const { store, game, play } = setup(t);
  store.db.exec("CREATE TRIGGER fail_word BEFORE UPDATE OF last_word ON word_chain_game BEGIN SELECT RAISE(ABORT, 'failure'); END");
  assert.throws(() => play('elma'));
  assert.equal(game.state().last_word, null);
  assert.equal(store.db.prepare('SELECT * FROM users').all().length, 0);
  assert.equal(store.db.prepare('SELECT * FROM word_chain_moves').all().length, 0);
  store.db.exec('DROP TRIGGER fail_word'); play('elma');
  store.db.exec("CREATE TRIGGER fail_reset_word BEFORE UPDATE OF last_word ON word_chain_game BEGIN SELECT RAISE(ABORT, 'failure'); END");
  assert.throws(() => game.reset('200'));
  assert.equal(game.state().last_word, 'elma');
  assert.equal(store.db.prepare('SELECT * FROM word_chain_moves').all().length, 1);
});

test('reset requires confirmation, preserves disabled state and users, ignores old events', async (t) => {
  const { store, game, play } = setup(t); play('elma'); game.setChannel(null);
  const registry = new Registry(); const module = createWordChainModule(store); module.register(registry);
  const command = registry.commands.get('wordchain')!;
  const context = { client: new Client({ intents: [] }), guildId: 'guild', logger: createLogger([], { log() {} }), signal: new AbortController().signal };
  const replies: unknown[] = [];
  const buttons = bindResetButtons(registry, context, replies, a);
  t.after(async () => { buttons.detach(); await module.stop!(); });
  const interaction = { id: '150', guildId: 'guild', user: { id: a }, options: { getSubcommand: () => 'reset' },
    editReply: async (data: unknown) => { replies.push(data); } } as unknown as ChatInputCommandInteraction;
  await command.execute(interaction, context);
  await buttons.click('cancel');
  assert.equal(game.state().last_word, 'elma');
  await command.execute(interaction, context);
  await buttons.click('confirm');
  assert.equal((replies.at(-1) as { content: string }).content, 'Kelime geçmişi silindi.');
  assert.equal(game.state().channel_id, null);
  assert.equal(game.state().last_word, null);
  assert.equal(store.db.prepare('SELECT * FROM users').all().length, 1);
  assert.equal(store.db.prepare('SELECT * FROM word_chain_moves').all().length, 0);
  game.setChannel('channel');
  assert.equal(play('elma', b, '199').kind, 'ignored');
  assert.equal(play('elma', b, '201').kind, 'accepted');
});

test('word state and used-word history survive reopening', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'louka-word-'));
  const store = new SqliteStore(join(dir, 'db.sqlite'), join(dir, 'backups'));
  t.after(async () => { await store.close(); rmSync(dir, { recursive: true, force: true }); });
  store.open(); const game = new WordChainService(store); game.setChannel('channel');
  const move = { channelId: 'channel', userId: a, messageId: '100', content: 'elma' };
  game.play(move); await store.close(); store.open();
  assert.equal(game.state().last_word, 'elma');
  assert.equal(game.play(move).kind, 'ignored');
  assert.equal(store.db.prepare('SELECT word FROM word_chain_moves').get() && game.state().last_user_id, a);
});

test('adapter replies briefly to rejected words, ignores unrelated messages, and preserves accepted moves on reaction failure', async (t) => {
  const { store, game } = setup(t);
  const registry = new Registry(); createWordChainModule(store).register(registry); registry.seal();
  const client = new Client({ intents: [] }); const logger = createLogger([], { log() {} });
  const tasks = new TaskGroup(logger);
  t.after(registry.bind({ client, guildId: 'guild', logger, signal: new AbortController().signal }, tasks));
  const reactions: string[] = []; let messages = 0;
  const replies: Array<{ content: string; allowedMentions: { parse: string[]; repliedUser: boolean } }> = [];
  const message = { ...plainMessage, guildId: 'guild', channelId: 'channel', id: '100', content: 'elma',
    author: { id: a, bot: false, send: async () => { messages++; } },
    react: async (emoji: string) => { reactions.push(emoji); }, reply: async (reply: typeof replies[number]) => { replies.push(reply); return { delete: async () => {} }; } };
  const emit = (override: object) => client.emit(Events.MessageCreate, { ...message, ...override } as unknown as ClientEvents[Events.MessageCreate][0]);
  for (const override of [{ guildId: null }, { guildId: 'other' }, { channelId: 'other' }, { system: true },
    { author: { id: a, bot: true }, channelId: 'other' }]) emit(override);
  await tasks.drain(); assert.equal(reactions.length, 0); assert.equal(replies.length, 0);
  const removed: string[] = [];
  const strays = [{ author: { id: 'other-bot', bot: true } }, { webhookId: 'hook' }, { attachments: new Collection([['1', {}]]) }, { content: '' }];
  for (const override of strays) emit({ ...override, id: '90', delete: async () => { removed.push('stray'); } });
  await tasks.drain(); assert.equal(reactions.length, 0);
  assert.deepEqual(replies.map(reply => reply.content), strays.map(() => 'Bu kanal oyun için ayrılmış.'));
  replies.length = 0;
  emit({}); await tasks.drain(); assert.equal(replies.length, 0);
  emit({ id: '101', content: 'armut' }); await tasks.drain();
  assert.deepEqual(reactions, ['✅', '❌']); assert.equal(messages, 0);
  assert.equal(replies[0]?.content, 'Başka bir oyuncuyu bekle.');
  assert.deepEqual(replies[0]?.allowedMentions, { parse: [], repliedUser: false });
  let messageId = 102;
  for (const [content, expected] of [
    ['armut!', 'Tek bir kelime yaz.'],
    ['asdfgh', 'Bu kelime sözlükte yok.'],
    ['kalem', 'Kelimen **a** harfiyle başlamalı.'],
  ]) {
    emit({ id: String(messageId++), content, author: { id: b, bot: false }, react: async () => { throw new Error('Missing Permissions'); } });
    await tasks.drain(); assert.equal(replies.at(-1)?.content, expected);
  }
  emit({ id: String(messageId++), content: 'armut', author: { id: b, bot: false }, react: async () => { throw new Error('Missing Permissions'); } });
  await tasks.drain(); assert.equal(game.state().last_word, 'armut');
  emit({ id: String(messageId++), content: 'tarla' }); await tasks.drain();
  emit({ id: String(messageId++), content: 'armut', author: { id: b, bot: false } }); await tasks.drain();
  assert.equal(replies.at(-1)?.content, 'Bu kelime kullanıldı.');
  emit({ id: String(messageId++), content: 'araba', author: { id: b, bot: false }, reply: async () => { throw new Error('Missing Permissions'); } });
  await tasks.drain(); assert.equal(game.state().last_word, 'araba');
  emit({ id: String(messageId++), content: 'armut', author: { id: b, bot: false }, reply: async () => { throw new Error('Missing Permissions'); } });
  await tasks.drain(); assert.equal(game.state().last_word, 'araba');
});

test('both setup commands reject sharing a channel between games', async (t) => {
  const { store, game } = setup(t);
  const registry = new Registry(); createWordChainModule(store).register(registry); createCountingModule(store).register(registry);
  const context = { client: { channels: { fetch: async () => ({ id: 'channel', type: 0, guildId: 'guild',
    guild: { members: { fetchMe: async () => ({}) } }, permissionsFor: () => ({ has: () => true }) }) } },
    guildId: 'guild', logger: createLogger([], { log() {} }), signal: new AbortController().signal };
  const interaction = { options: { getSubcommand: () => 'setup', getChannel: () => ({ id: 'channel' }) }, editReply: async () => {} };
  await assert.rejects(registry.commands.get('counting')!.execute(interaction as unknown as ChatInputCommandInteraction, context as never), /kullanılıyor/);
  game.setChannel(null); store.db.prepare("UPDATE counting_game SET channel_id = 'channel'").run();
  await assert.rejects(registry.commands.get('wordchain')!.execute(interaction as unknown as ChatInputCommandInteraction, context as never), /kullanılıyor/);
});

test('with replies off, wrong and off-topic messages get no text but are still reacted to and removed', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { store, game } = setup(t);
  const module = createWordChainModule(store), registry = new Registry(); module.register(registry); registry.seal();
  const client = new Client({ intents: [] }), logger = createLogger([], { log() {} });
  const context = { client, guildId: 'guild', logger, signal: new AbortController().signal };
  const tasks = new TaskGroup(logger), detach = registry.bind(context, tasks);
  t.after(async () => { detach(); await module.stop?.(); });
  assert.equal(game.replies(), true);
  const edits: unknown[] = [];
  const command = (state: string) => registry.commands.get('wordchain')!.execute({
    options: { getSubcommand: () => 'replies', getString: (name: string) => { assert.equal(name, 'state'); return state; } },
    editReply: async (reply: unknown) => { edits.push(reply); },
  } as unknown as ChatInputCommandInteraction, context as never);
  await command('off');
  assert.equal(game.replies(), false);
  assert.deepEqual(edits, [{ content: 'Hata ve uyarı mesajları: Kapalı.', allowedMentions: { parse: [] } }]);
  const reactions: string[] = [], replies: string[] = [], removed: string[] = [];
  const base = { ...plainMessage, guildId: 'guild', channelId: 'channel', author: { id: a, bot: false },
    react: async (emoji: string) => { reactions.push(emoji); },
    reply: async (reply: { content: string }) => { replies.push(reply.content); return { delete: async () => {} }; } };
  const emit = (override: object) => client.emit(Events.MessageCreate, { ...base, ...override } as unknown as ClientEvents[Events.MessageCreate][0]);
  emit({ id: '100', content: 'elma' });
  emit({ id: '101', content: 'kalem', author: { id: b, bot: false }, delete: async () => { removed.push('wrong'); } });
  emit({ id: '102', content: '', delete: async () => { removed.push('stray'); } });
  await tasks.drain();
  assert.deepEqual(reactions, ['✅', '❌']); assert.deepEqual(replies, []);
  t.mock.timers.tick(10_000); await setImmediate();
  assert.deepEqual(removed.sort(), ['stray', 'wrong']);
  game.reset('200'); assert.equal(game.replies(), false);
  await command('on'); assert.equal(game.replies(), true);
});
