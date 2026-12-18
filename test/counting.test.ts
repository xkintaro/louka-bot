import { plainMessage } from './plain-message.js';
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, Events, type ClientEvents, type ChatInputCommandInteraction } from 'discord.js';
import { SqliteStore } from '../src/storage/database.js';
import { CountingService } from '../src/modules/counting/service.js';
import { createCountingModule } from '../src/modules/counting/index.js';
import { Registry } from '../src/core/registry.js';
import { TaskGroup } from '../src/core/tasks.js';
import { createLogger } from '../src/core/logger.js';
import { bindResetButtons } from './reset-helpers.js';
import { readBotAdmins } from '../src/config.js';

const a = '111111111111111111', b = '222222222222222222';
function setup(t: TestContext) {
  const store = new SqliteStore(':memory:', '.'); store.open();
  t.after(() => store.close());
  const game = new CountingService(store); game.setChannel('channel');
  const play = (content: string, userId = a, messageId = '100') => game.play({ channelId: 'channel', userId, messageId, content });
  return { store, game, play };
}

test('starts at one; incorrect moves and consecutive player never alter state', async (t) => {
  const { game, play, store } = setup(t);
  assert.equal(play('1').kind, 'accepted');
  const before = game.state();
  assert.equal(play('2', a, '101').kind, 'rejected');
  let messageId = 102;
  for (const content of ['3', '-2', '2.0', '02', '2 text', '1+1', '', '999999999999999999999999']) {
    assert.equal(play(content, b, String(messageId++)).kind, 'rejected');
    assert.deepEqual(game.state(), before);
  }
  assert.equal(play(' 2 ', b, String(messageId)).kind, 'accepted');
  assert.equal(game.state().last_number, '2');
  assert.equal(store.db.prepare('SELECT * FROM counting_moves').all().length, 2);
});

test('duplicate and late message events cannot advance state twice', (t) => {
  const { play, game } = setup(t);
  play('1');
  assert.equal(play('1').kind, 'ignored');
  assert.equal(play('2', b, '99').kind, 'ignored');
  assert.equal(play('2', b, '101').kind, 'accepted');
  assert.equal(game.state().last_number, '2');
});

test('turn violation takes priority even when the last player writes the wrong number', (t) => {
  const { play, game } = setup(t);
  play('1');
  let messageId = 101;
  for (const content of ['2', '3', 'wrong']) {
    assert.deepEqual(play(content, a, String(messageId++)), { kind: 'rejected', reason: 'turn', expected: '2' });
  }
  assert.equal(game.state().last_number, '1');
  assert.deepEqual(play('3', b, String(messageId)), { kind: 'rejected', reason: 'number', expected: '2' });
});

test('rejected counting moves reply with a short reason without DMs or mentions', async (t) => {
  const { store, play } = setup(t); play('1');
  const registry = new Registry(); createCountingModule(store).register(registry); registry.seal();
  const client = new Client({ intents: [] });
  const logger = createLogger([], { log() {} });
  const tasks = new TaskGroup(logger);
  const detach = registry.bind({ client, guildId: 'guild', logger, signal: new AbortController().signal }, tasks);
  t.after(detach);
  let messages = 0, reactions = 0;
  const replies: Array<{ content: string; allowedMentions: { parse: string[]; repliedUser: boolean } }> = [];
  client.emit(Events.MessageCreate, { ...plainMessage, guildId: 'guild', channelId: 'channel', id: '101', content: '9',
    author: { id: a, bot: false, send: async () => { messages++; } },
    react: async () => { reactions++; }, reply: async (reply: typeof replies[number]) => { replies.push(reply); return { delete: async () => {} }; },
  } as unknown as ClientEvents[Events.MessageCreate][0]);
  await tasks.drain();
  assert.equal(messages, 0);
  assert.equal(reactions, 1);
  assert.equal(replies[0]?.content, 'Başka bir oyuncuyu bekle.');
  assert.deepEqual(replies[0]?.allowedMentions, { parse: [], repliedUser: false });
  client.emit(Events.MessageCreate, { ...plainMessage, guildId: 'guild', channelId: 'channel', id: '102', content: '9',
    author: { id: b, bot: false }, react: async () => { throw new Error('Missing Permissions'); },
    reply: async (reply: typeof replies[number]) => { replies.push(reply); return { delete: async () => {} }; },
  } as unknown as ClientEvents[Events.MessageCreate][0]);
  await tasks.drain();
  assert.equal(replies[1]?.content, 'Sıradaki sayı: **2**.');
});
test('a burst of competing attempts accepts exactly one next number', async (t) => {
  const { play, game, store } = setup(t);
  play('1');
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => Promise.resolve().then(() => play('2', b, String(101 + i)))));
  assert.equal(results.filter((r) => r.kind === 'accepted').length, 1);
  assert.equal(game.state().last_number, '2');
  assert.equal(store.db.prepare('SELECT * FROM counting_moves').all().length, 2);
});

test('disable and channel change preserve last player and current number', (t) => {
  const { game, play } = setup(t);
  play('1'); game.setChannel(null);
  assert.equal(play('2', b, '101').kind, 'ignored');
  game.setChannel('other');
  assert.equal(play('2', b, '101').kind, 'ignored');
  const result = game.play({ channelId: 'other', userId: a, messageId: '102', content: '2' });
  assert.equal(result.kind, 'rejected');
  assert.equal(game.state().last_number, '1');
});

test('database failure rolls back user, move ledger and counter together', (t) => {
  const { store, play, game } = setup(t);
  store.db.exec("CREATE TRIGGER fail_count BEFORE UPDATE OF last_number ON counting_game BEGIN SELECT RAISE(ABORT, 'test failure'); END");
  assert.throws(() => play('1'));
  assert.equal(game.state().last_number, '0');
  assert.equal(store.db.prepare('SELECT * FROM users').all().length, 0);
  assert.equal(store.db.prepare('SELECT * FROM counting_moves').all().length, 0);
});

test('reset removes all counting progress, preserves channel and rejects pre-reset events', (t) => {
  const { game, play, store } = setup(t);
  play('1'); play('2', b, '101');
  game.reset('200');
  assert.equal(game.state().channel_id, 'channel');
  assert.equal(game.state().last_number, '0');
  assert.equal(game.state().last_user_id, null);
  assert.equal(store.db.prepare('SELECT * FROM counting_moves').all().length, 0);
  assert.equal(store.db.prepare('SELECT * FROM users').all().length, 2);
  assert.equal(play('1', a, '100').kind, 'ignored');
  assert.equal(play('1', b, '201').kind, 'accepted');
});

test('failed reset rolls back history deletion as well as current state', (t) => {
  const { game, play, store } = setup(t);
  play('1');
  const before = game.state();
  store.db.exec("CREATE TRIGGER fail_reset BEFORE UPDATE OF last_number ON counting_game BEGIN SELECT RAISE(ABORT, 'failure'); END");
  assert.throws(() => game.reset('200'));
  assert.deepEqual(game.state(), before);
  assert.equal(store.db.prepare('SELECT * FROM counting_moves').all().length, 1);
});

test('reset command requires a button confirmation and preserves disabled state', async (t) => {
  const { game, play, store } = setup(t);
  play('1'); game.setChannel(null);
  const registry = new Registry(); const module = createCountingModule(store); module.register(registry);
  const command = registry.commands.get('counting')!;
  const logger = createLogger([], { log() {} });
  const client = new Client({ intents: [] });
  const context = { client, logger, guildId: 'guild', signal: new AbortController().signal };
  const replies: unknown[] = [];
  const buttons = bindResetButtons(registry, context, replies, a);
  t.after(async () => { buttons.detach(); await module.stop!(); });
  const interaction = { id: '150', guildId: 'guild', user: { id: a }, options: { getSubcommand: () => 'reset' },
    editReply: async (data: unknown) => { replies.push(data); } } as unknown as ChatInputCommandInteraction;
  await command.execute(interaction, context);
  await buttons.click('cancel');
  assert.equal(game.state().last_number, '1');
  await command.execute(interaction, context);
  await buttons.click('confirm');
  assert.equal((replies.at(-1) as { content: string }).content, 'İlerleme silindi.');
  assert.equal(game.state().last_number, '0');
  assert.equal(game.state().channel_id, null);
});

test('accepted state and duplicate detection survive reopening', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'louka-count-'));
  const store = new SqliteStore(join(dir, 'db.sqlite'), join(dir, 'backups'));
  t.after(async () => { await store.close(); rmSync(dir, { recursive: true, force: true }); });
  store.open();
  const game = new CountingService(store); game.setChannel('channel');
  const move = { channelId: 'channel', userId: a, messageId: '100', content: '1' };
  game.play(move); await store.close(); store.open();
  assert.equal(game.state().last_user_id, a);
  assert.equal(game.play(move).kind, 'ignored');
});

test('message adapter ignores bots, webhooks, system messages and unrelated channels', async (t) => {
  const { store, game } = setup(t);
  const registry = new Registry(); createCountingModule(store).register(registry); registry.seal();
  const client = new Client({ intents: [] });
  const logger = createLogger([], { log() {} });
  const tasks = new TaskGroup(logger);
  const detach = registry.bind({ client, guildId: 'guild', logger, signal: new AbortController().signal }, tasks);
  t.after(detach);
  let reactions = 0;
  const message = { ...plainMessage, guildId: 'guild', channelId: 'channel', author: { id: a, bot: false }, id: '100', content: '1',
    react: async () => { reactions++; }, reply: async () => {} };
  for (const override of [{ guildId: 'other' }, { channelId: 'other' }, { author: { id: a, bot: true } }, { webhookId: 'webhook' }, { system: true }]) {
    client.emit(Events.MessageCreate, { ...message, ...override } as unknown as ClientEvents[Events.MessageCreate][0]);
  }
  await tasks.drain(); assert.equal(reactions, 0);
  client.emit(Events.MessageCreate, { ...message, react: async () => { throw new Error('Missing Permissions'); } } as unknown as ClientEvents[Events.MessageCreate][0]);
  await tasks.drain(); assert.equal(game.state().last_number, '1');
});

test('BOT_ADMINS replaces Manage Server for game commands and their reset confirmation', async (t) => {
  const { game, play, store } = setup(t);
  play('1');
  const admins = readBotAdmins({ BOT_ADMINS: ` ${a} , 333333333333333333 ` });
  assert.deepEqual([...admins], [a, '333333333333333333']);
  assert.equal(readBotAdmins({}).size, 0);
  assert.throws(() => readBotAdmins({ BOT_ADMINS: `${a},abc` }), /BOT_ADMINS/);
  const registry = new Registry(); const module = createCountingModule(store, admins); module.register(registry);
  const command = registry.commands.get('counting')!;
  assert.equal(command.data.toJSON().default_member_permissions, null);
  assert.equal(command.userPermissions, undefined);
  const context = { client: new Client({ intents: [] }), logger: createLogger([], { log() {} }), guildId: 'guild', signal: new AbortController().signal };
  const asUser = (id: string) => ({ user: { id }, memberPermissions: { has: () => true } }) as unknown as ChatInputCommandInteraction;
  for (const policy of command.policies!) assert.throws(() => policy(asUser(b), context), /yetkin yok/);
  for (const policy of command.policies!) policy(asUser(a), context);
  const replies: unknown[] = [];
  const buttons = bindResetButtons(registry, context, replies, a);
  t.after(async () => { buttons.detach(); await module.stop!(); });
  const interaction = { id: '150', guildId: 'guild', user: { id: a }, options: { getSubcommand: () => 'reset' },
    editReply: async (data: unknown) => { replies.push(data); } } as unknown as ChatInputCommandInteraction;
  await command.execute(interaction, context);
  await buttons.click('confirm', { memberPermissions: { has: () => false } });
  assert.equal((replies.at(-1) as { content: string }).content, 'İlerleme silindi.');
  assert.equal(game.state().last_number, '0');
  const defaults = new Registry(); createCountingModule(store).register(defaults);
  assert.equal(defaults.commands.get('counting')!.data.toJSON().default_member_permissions, '32');
});
