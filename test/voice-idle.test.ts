import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setImmediate } from 'node:timers/promises';
import { VoiceConnectionStatus, type VoiceConnection, type JoinVoiceChannelOptions } from '@discordjs/voice';
import { ChannelType, Client, GatewayIntentBits, PermissionFlagsBits, type ChatInputCommandInteraction, type VoiceChannel } from 'discord.js';
import { createVoiceIdleModule, type VoiceIdleAdapter } from '../src/modules/voice-idle/index.js';
import { SqliteStore } from '../src/storage/database.js';
import { Registry } from '../src/core/registry.js';
import { createLogger } from '../src/core/logger.js';
import { createRouter } from '../src/core/router.js';
import { TaskGroup } from '../src/core/tasks.js';
import { bindResetButtons } from './reset-helpers.js';
import type { ExecutionContext } from '../src/core/contracts.js';

class FakeConnection extends EventEmitter {
  state: { status: VoiceConnectionStatus } = { status: VoiceConnectionStatus.Signalling };
  joinConfig = { channelId: '' };
  destroyed = 0;
  destroy() { this.destroyed++; this.state.status = VoiceConnectionStatus.Destroyed; }
}

function fixture(t: import('node:test').TestContext) {
  const current = new FakeConnection();
  const joins: JoinVoiceChannelOptions[] = [];
  const signals: AbortSignal[] = [];
  const adapter: VoiceIdleAdapter = {
    join(options) { current.joinConfig.channelId = options.channelId; current.state.status = VoiceConnectionStatus.Signalling; joins.push(options); return current as unknown as VoiceConnection; },
    async ready(_connection, signal) { signals.push(signal); signal.throwIfAborted(); current.state.status = VoiceConnectionStatus.Ready; },
  };
  const database = new SqliteStore(':memory:', '.');
  database.open();
  const module = createVoiceIdleModule(database, adapter);
  const registry = new Registry(); module.register(registry);
  const controller = new AbortController(); const replies: unknown[] = []; const logs: string[] = [];
  const channel = {
    id: '345678901234567890', guildId: 'guild', type: ChannelType.GuildVoice, full: false,
    guild: { members: { async fetchMe() { return { voice: { channelId: null } }; } }, voiceAdapterCreator: () => {} },
    permissionsFor: () => ({ has: (_permissions: unknown) => true }),
  };
  const client = new Client({ intents: [] });
  client.channels.fetch = async () => channel as unknown as VoiceChannel;
  const context: ExecutionContext = { client, guildId: 'guild', signal: controller.signal,
    logger: createLogger([], { log(line: string) { logs.push(line); } }) };
  const raw = {
    id: 'interaction', guildId: 'guild', user: { id: '123456789012345678' }, commandName: 'jumpvoice', deferred: false, replied: false,
    memberPermissions: { has: () => true },
    isChatInputCommand: () => true, isAutocomplete: () => false,
    options: {
      getSubcommand: () => 'setup',
      getChannel(name: string, required: boolean) { assert.equal(name, 'channel'); assert.equal(required, true); return { id: channel.id }; },
    },
    async deferReply() { raw.deferred = true; },
    async editReply(options: unknown) { replies.push(options); },
    async reply(options: unknown) { replies.push(options); },
  };
  void module.start!(context);
  const buttons = bindResetButtons(registry, context, replies, raw.user.id);
  t.after(async () => { buttons.detach(); controller.abort(); await module.stop!(); await database.close(); });
  const run = (action: 'setup' | 'status' | 'reset') => registry.commands.get('jumpvoice')!.execute({ ...raw, options: { ...raw.options, getSubcommand: () => action } } as unknown as ChatInputCommandInteraction, context);
  return { run, buttons, database, module, registry, command: registry.commands.get('jumpvoice')!, adapter, current, joins, signals,
    channel, context, controller, replies, raw, logs, interaction: raw as unknown as ChatInputCommandInteraction };
}

test('setup connects muted and deafened, moves to a new channel and cleans up on stop', async (t) => {
  const f = fixture(t);
  assert.deepEqual(f.module.intents, [GatewayIntentBits.GuildVoiceStates]);
  await f.run('setup'); await setImmediate();
  assert.equal(f.joins[0]?.selfMute, true); assert.equal(f.joins[0]?.selfDeaf, true);
  assert.equal(f.joins[0]?.channelId, f.channel.id);
  assert.equal(f.signals.length, 1);
  assert.deepEqual(f.replies[0], { content: 'Otomatik katılma: <#345678901234567890>.', allowedMentions: { parse: [] } });
  f.channel.id = '456789012345678901';
  await f.run('setup'); await setImmediate();
  assert.equal(f.joins[1]?.channelId, f.channel.id);
  assert.equal(f.current.listenerCount(VoiceConnectionStatus.Disconnected), 1);
  assert.equal(f.current.listenerCount('error'), 1);
  await f.module.stop!();
  const destroyed = f.current.destroyed;
  await f.module.stop!(); assert.equal(f.current.destroyed, destroyed);
});

test('setup rejects another guild, nonvoice channels and missing permissions before saving', async (t) => {
  for (const change of [
    (f: ReturnType<typeof fixture>) => { f.channel.guildId = 'other'; },
    (f: ReturnType<typeof fixture>) => { f.channel.type = ChannelType.GuildText; },
    (f: ReturnType<typeof fixture>) => { f.channel.permissionsFor = () => ({ has: () => false }); },
  ]) {
    const f = fixture(t); change(f);
    await assert.rejects(f.run('setup'));
    assert.deepEqual(f.joins, []);
    assert.equal((f.database.db.prepare('SELECT channel_id FROM voice_idle_settings').get() as { channel_id: null }).channel_id, null);
  }
});

test('failed automatic connection is destroyed while the saved channel is kept for retry', async (t) => {
  const f = fixture(t);
  f.adapter.ready = async () => { throw new Error('timeout'); };
  await f.run('setup'); await setImmediate();
  assert.equal(f.current.destroyed, 1);
  assert.equal((f.database.db.prepare('SELECT channel_id FROM voice_idle_settings').get() as { channel_id: string }).channel_id, f.channel.id);
  assert.ok(f.logs.length >= 1);
});

test('shutdown interrupts a pending automatic connection and releases it', async (t) => {
  const f = fixture(t);
  f.adapter.ready = async (_connection, signal) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  await f.run('setup'); await setImmediate();
  f.controller.abort(); await f.module.stop!();
  assert.equal(f.current.destroyed, 1);
});

test('router denies unauthorized setup without initiating a voice connection', async (t) => {
  const f = fixture(t); f.raw.memberPermissions.has = () => false;
  await createRouter(f.registry.commands, f.context)(f.interaction);
  assert.deepEqual(f.joins, []);
  assert.match(JSON.stringify(f.replies), /yetkin yok/);
});

test('only renamed voice commands are registered, with identical authorization', (t) => {
  const f = fixture(t);
  assert.deepEqual([...f.registry.commands.keys()], ['jumpvoice']);
  for (const command of f.registry.commands.values()) {
    assert.equal(command.userPermissions, PermissionFlagsBits.ManageGuild);
    assert.equal(command.defer, 'ephemeral');
  }
  const subcommands = f.command.data.toJSON().options!;
  assert.deepEqual(subcommands.map((sub) => sub.name), ['setup', 'status', 'reset']);
  for (const name of ['reset', 'status']) {
    const sub = subcommands.find((option) => option.name === name)!;
    assert.deepEqual('options' in sub ? sub.options : [], []);
  }
});

test('status reports disabled settings without joining or changing the database', async (t) => {
  const f = fixture(t);
  await f.run('status');
  assert.deepEqual(f.replies, [{ content: 'Otomatik katılma: Kapalı\nKayıtlı kanal: Yok\nBulunduğu kanal: Yok\nBağlantı: Bağlı değil', allowedMentions: { parse: [] } }]);
  assert.equal(f.joins.length, 0);
  assert.equal((f.database.db.prepare('SELECT channel_id FROM voice_idle_settings').get() as { channel_id: string | null }).channel_id, null);
});

test('status distinguishes saved channel from actual channel and handles pending connections', async (t) => {
  const f = fixture(t);
  f.database.db.prepare('UPDATE voice_idle_settings SET channel_id = ?, enabled = 1').run(f.channel.id);
  const status = () => f.run('status');
  await status();
  assert.match(JSON.stringify(f.replies.at(-1)), /Açık.*345678901234567890.*Yeniden denenecek/);
  f.context.client.guilds.cache.set('guild', { members: { me: { voice: { channelId: '456789012345678901' } } } } as unknown as import('discord.js').Guild);
  await f.run('setup'); await setImmediate();
  await status();
  assert.deepEqual(f.replies.at(-1), { content: 'Otomatik katılma: Açık\nKayıtlı kanal: <#345678901234567890>\nBulunduğu kanal: <#456789012345678901>\nBağlantı: Bağlı', allowedMentions: { parse: [] } });
  f.current.state.status = VoiceConnectionStatus.Connecting;
  await status();
  assert.match(JSON.stringify(f.replies.at(-1)), /Bağlanıyor/);
  f.context.client.guilds.cache.clear();
  f.current.state.status = VoiceConnectionStatus.Ready;
  await status();
  assert.match(JSON.stringify(f.replies.at(-1)), /Yeniden denenecek/);
});

test('setup saves before connecting and reset deletes configuration', async (t) => {
  const f = fixture(t);
  await f.run('setup');
  assert.equal((f.database.db.prepare('SELECT channel_id FROM voice_idle_settings').get() as { channel_id: string }).channel_id, f.channel.id);
  await setImmediate();
  assert.equal(f.joins.length, 1);
  await f.run('reset');
  assert.equal((f.replies.at(-1) as { content: string }).content, 'Ses kanalı ayarları silinecek. Emin misin?');
  await f.buttons.click('confirm');
  assert.equal((f.replies.at(-1) as { content: string }).content, 'Ses kanalı ayarları silindi.');
  await setImmediate();
  assert.equal((f.database.db.prepare('SELECT channel_id FROM voice_idle_settings').get() as { channel_id: string | null }).channel_id, null);
  assert.equal(f.current.destroyed, 1);
});

test('setup can save a full channel but does not join until capacity is available', async (t) => {
  const f = fixture(t); f.channel.full = true;
  f.channel.permissionsFor = () => ({ has: (permission) => permission !== PermissionFlagsBits.MoveMembers });
  await f.run('setup');
  await setImmediate();
  assert.equal(f.joins.length, 0);
  assert.equal((f.database.db.prepare('SELECT channel_id FROM voice_idle_settings').get() as { channel_id: string }).channel_id, f.channel.id);
});

test('startup restores the saved channel only after Discord is ready', async (t) => {
  const f = fixture(t);
  f.database.db.prepare('UPDATE voice_idle_settings SET channel_id = ?, enabled = 1').run(f.channel.id);
  // Recreate just as a fresh process would, using the same database.
  await f.module.stop!();
  const restarted = createVoiceIdleModule(f.database, f.adapter);
  const registry = new Registry(); restarted.register(registry); registry.seal();
  await restarted.start!(f.context);
  const tasks = new TaskGroup(f.context.logger);
  const unbind = registry.bind(f.context, tasks);
  t.after(async () => { unbind(); await restarted.stop!(); });
  assert.equal(f.joins.length, 0);
  f.context.client.emit('clientReady', f.context.client as Client<true>);
  await tasks.drain(); await setImmediate();
  assert.equal(f.joins.length, 1);
});

test('clear cancels a setup still fetching its channel, preventing a stale DB write', async (t) => {
  const f = fixture(t); let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  f.context.client.channels.fetch = async () => { await pending; return f.channel as unknown as VoiceChannel; };
  const setup = f.run('setup');
  const rejected = assert.rejects(setup, /iptal/);
  await f.run('reset');
  await f.buttons.click('confirm');
  release(); await rejected; await setImmediate();
  assert.equal((f.database.db.prepare('SELECT channel_id FROM voice_idle_settings').get() as { channel_id: string | null }).channel_id, null);
  assert.equal(f.joins.length, 0);
});

test('failed setting writes preserve the running automatic configuration', async (t) => {
  const f = fixture(t);
  await f.run('setup');
  await setImmediate();
  f.database.db.exec("CREATE TRIGGER deny_voice_change BEFORE UPDATE ON voice_idle_settings BEGIN SELECT RAISE(ABORT, 'db failure'); END");
  await f.run('reset');
  await f.buttons.click('confirm');
  assert.match(JSON.stringify(f.replies.at(-1)), /İşlem tamamlanamadı/);
  assert.equal(f.current.destroyed, 0);
  assert.deepEqual(f.database.db.prepare('SELECT channel_id, enabled FROM voice_idle_settings').get(), { channel_id: f.channel.id, enabled: 1 });
});

test('cancel reset button leaves the saved channel and active connection untouched', async (t) => {
  const f = fixture(t);
  await f.run('setup'); await setImmediate();
  await f.run('reset');
  await f.buttons.click('cancel');
  assert.deepEqual(f.database.db.prepare('SELECT channel_id, enabled FROM voice_idle_settings').get(), { channel_id: f.channel.id, enabled: 1 });
  assert.equal(f.current.destroyed, 0);
  assert.equal(f.joins.length, 1);
});

test('legacy inactive voice configuration stays inactive across restart', async (t) => {
  const f = fixture(t);
  f.database.db.prepare('UPDATE voice_idle_settings SET channel_id = ?, enabled = 0').run(f.channel.id);
  await f.module.stop!();
  const restarted = createVoiceIdleModule(f.database, f.adapter);
  const registry = new Registry(); restarted.register(registry); registry.seal();
  await restarted.start!(f.context);
  const tasks = new TaskGroup(f.context.logger); const unbind = registry.bind(f.context, tasks);
  t.after(async () => { unbind(); await restarted.stop!(); });
  f.context.client.emit('clientReady', f.context.client as Client<true>);
  await tasks.drain(); await setImmediate();
  assert.equal(f.joins.length, 0);
});

test('a voice reset prompt cannot clear settings changed by a later setup', async (t) => {
  const f = fixture(t);
  await f.run('setup'); await setImmediate();
  await f.run('reset');
  f.channel.id = '456789012345678901';
  await f.run('setup'); await setImmediate();
  await f.buttons.click('confirm');
  assert.match(JSON.stringify(f.replies.at(-1)), /Ayar değişti/);
  assert.deepEqual(f.database.db.prepare('SELECT channel_id, enabled FROM voice_idle_settings').get(), { channel_id: f.channel.id, enabled: 1 });
});
