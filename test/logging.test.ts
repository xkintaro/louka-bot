import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AttachmentBuilder, Client, Collection, EmbedBuilder, Events, GatewayIntentBits, MessageFlags, MessageFlagsBitField, Partials, type ChatInputCommandInteraction } from 'discord.js';
import { SqliteStore } from '../src/storage/database.js';
import { createLoggingModule } from '../src/modules/logging/index.js';
import { LoggingSettings } from '../src/modules/logging/settings.js';
import { AuditLogService, content } from '../src/modules/logging/service.js';
import { createModerationModule } from '../src/modules/moderation/index.js';
import { Registry } from '../src/core/registry.js';
import { TaskGroup } from '../src/core/tasks.js';
import { createLogger } from '../src/core/logger.js';
import { createRouter } from '../src/core/router.js';
import { createModules } from '../src/modules/index.js';
import { LOG_TEXT_FILE, splitPages, identities, LogTextCache, components, fullTextFile, pageEmbed } from '../src/modules/logging/pages.js';
import { record, decodeIdentityId, identityId, identityText } from '../src/modules/logging/record.js';
import { messages } from '../src/messages.js';
import { ResetConfirmations } from '../src/modules/reset-confirmations.js';
import type { ExecutionContext, ResetExecution } from '../src/core/contracts.js';
import { bindResetButtons } from './reset-helpers.js';

const destination = '333333333333333333', source = '444444444444444444', user = '111111111111111111';
function fixture(t: TestContext, bind = true) {
  const store = new SqliteStore(':memory:', '.'); store.open();
  const settings = new LoggingSettings(store), audit = new AuditLogService(settings), registry = new Registry();
  const module = createLoggingModule(audit, { removalGraceMs: 0, bulkGraceMs: 0, deleteDelaysMs: [0] }); module.register(registry);
  const client = new Client({ intents: [] }), warnings: string[] = [], sent: Array<{ embeds: EmbedBuilder[]; allowedMentions: unknown;
    files?: AttachmentBuilder[];
    components?: Array<{ toJSON(): { type: number; components: Array<{ type: number; style: number; url?: string; label?: string; custom_id?: string; disabled?: boolean }> } }> }> = [];
  const controller = new AbortController();
  const context: ExecutionContext = { client, guildId: 'guild', signal: controller.signal,
    logger: createLogger([], { log(line: string) { warnings.push(line); } }) };
  const target = { id: destination, type: 0, guildId: 'guild',
    guild: { members: { fetchMe: async () => ({}) } }, permissionsFor: () => ({ has: () => true }),
    async send(data: typeof sent[number]) { sent.push(data); },
  };
  t.mock.method(client.channels, 'fetch', async () => target as never);
  const tasks = new TaskGroup(context.logger), unbind = bind ? registry.bind(context, tasks) : () => {};
  t.after(async () => { unbind(); await module.stop!(); await store.close(); });
  const emit = async (event: string, ...args: unknown[]) => {
    (client as unknown as { emit(name: string, ...data: unknown[]): boolean }).emit(event, ...args);
    await tasks.drain(); await audit.flush();
  };
  function message(overrides: object = {}) {
    return { id: '100', guildId: 'guild', channelId: source, author: { id: user, bot: false, username: 'Deniz',
      displayAvatarURL: () => 'https://cdn.discordapp.com/embed/avatars/0.png' },
      content: 'Merhaba', attachments: new Collection(), partial: false, ...overrides };
  }
  return { store, settings, audit, registry, module, client, context, target, sent, warnings, controller, emit, message };
}

test('logging opts into member/message events and uncached delete/member partials', (t) => {
  const f = fixture(t);
  assert.ok(f.module.intents!.includes(GatewayIntentBits.GuildMembers));
  assert.ok(f.module.partials!.includes(Partials.Message));
  assert.ok(f.module.partials!.includes(Partials.GuildMember));
});

test('delete logs cached and unknown content, without mentions, executor guesses or DB archives', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination);
  await f.emit(Events.MessageDelete, f.message());
  await f.emit(Events.MessageDelete, f.message({ id: '101', author: null, content: null, partial: true }));
  assert.equal(f.sent.length, 2);
  assert.deepEqual(f.sent[0]!.allowedMentions, { parse: [] });
  const first = f.sent[0]!.embeds[0]!.toJSON(), second = f.sent[1]!.embeds[0]!.toJSON();
  assert.equal(first.title, 'Mesaj silindi');
  assert.ok(first.description!.includes('**İçerik**\nMerhaba'));
  assert.ok(second.description!.includes('**Kullanıcı:** Erişilemiyor'));
  assert.ok(second.description!.includes('**İçerik**\nErişilemiyor'));
  assert.equal(first.description!.includes('Yetkili'), false);
  assert.deepEqual(first.fields, []);
  assert.equal(first.author!.name, 'Deniz');
  assert.equal(first.author!.icon_url, 'https://cdn.discordapp.com/embed/avatars/0.png');
  assert.equal(second.author, undefined);
  assert.equal(f.sent[0]!.components![0]!.toJSON().components.some(button => button.style === 5), false);
  assert.deepEqual((f.store.db.pragma('table_info(logging_settings)') as Array<{ name: string }>).map(row => row.name), ['id', 'channel_id']);
});

test('no channel, other guild, DM, bots, webhooks, system messages do not generate logs', async (t) => {
  const f = fixture(t);
  await f.emit(Events.MessageDelete, f.message());
  f.settings.setChannel(destination);
  for (const overrides of [{ guildId: 'other' }, { guildId: null },
    { author: { id: user, bot: true } }, { webhookId: 'hook' }, { system: true }]) {
    await f.emit(Events.MessageDelete, f.message(overrides));
  }
  assert.equal(f.sent.length, 0);
});

test('edits record before/after and attachment removals, skipping embed-only and unknown updates', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination);
  await f.emit(Events.MessageUpdate, f.message(), f.message());
  await f.emit(Events.MessageUpdate, f.message({ content: null, partial: true }), f.message({ content: null }));
  assert.equal(f.sent.length, 0);
  await f.emit(Events.MessageUpdate, f.message(), f.message({ content: 'Yeni metin' }));
  await f.emit(Events.MessageUpdate, f.message({ content: null, partial: true }), f.message({ content: 'Bilinen yeni metin' }));
  await f.emit(Events.MessageUpdate, f.message({ attachments: new Collection([['file', { id: 'file', name: 'belge.pdf', size: 128,
    url: 'https://cdn.discordapp.com/attachments/source/file/belge.pdf', contentType: 'application/pdf', spoiler: false }]]) }), f.message());
  assert.equal(f.sent.length, 3);
  assert.ok(f.sent[0]!.embeds[0]!.toJSON().description!.includes('**Önce**\nMerhaba'));
  assert.ok(f.sent[1]!.embeds[0]!.toJSON().description!.includes('**Önce**\nErişilemiyor'));
  assert.ok(f.sent[2]!.embeds[0]!.toJSON().description!.includes('**Ekler:** 1 → 0'));
  const button = f.sent[0]!.components![0]!.toJSON().components.find(button => button.style === 5)!;
  assert.equal(button.style, 5); assert.equal(button.label, 'Mesaja git');
  assert.equal(button.url, `https://discord.com/channels/guild/${source}/100`);
});

test('bulk deletion uses explicit guild scope and excludes suppressed/bot messages', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination); f.audit.suppress(['100']);
  const deleted = new Collection([['100', f.message()], ['101', f.message({ id: '101' })],
    ['102', f.message({ id: '102', author: { id: user, bot: true } })]]);
  await f.emit(Events.MessageBulkDelete, deleted, { id: source, guildId: 'other' });

  await f.emit(Events.MessageBulkDelete, deleted, { id: source, guildId: 'guild' });
  assert.equal(f.sent.length, 1);
  const embed = f.sent[0]!.embeds[0]!.toJSON();
  assert.equal(embed.title, 'Mesajlar silindi');
  assert.ok(embed.description!.includes('**Mesaj sayısı:** 1'));
});

test('member join/leave logs work with partial leave data and reject unrelated guilds/bots', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination);
  const member = { id: user, guild: { id: 'guild' }, user: { id: user, username: 'Deniz', bot: false,
    displayAvatarURL: () => 'https://cdn.discordapp.com/embed/avatars/0.png', createdTimestamp: 1700000000000 }, joinedTimestamp: 1700000100000 };
  await f.emit(Events.GuildMemberAdd, { ...member, guild: { id: 'other' } });
  await f.emit(Events.GuildMemberAdd, { ...member, user: { ...member.user, bot: true } });
  await f.emit(Events.GuildMemberAdd, member);
  await f.emit(Events.GuildMemberRemove, { ...member, partial: true, joinedTimestamp: null });
  assert.deepEqual(f.sent.map(data => data.embeds[0]!.toJSON().title), ['Üye katıldı', 'Üye ayrıldı']);
  assert.ok(f.sent[0]!.embeds[0]!.toJSON().description!.includes('**Hesap oluşturma:** <t:1700000000:f> · <t:1700000000:R>'));
  assert.equal(f.sent[1]!.embeds[0]!.toJSON().description!.includes('Katılma'), false);
  assert.equal(f.sent[0]!.embeds[0]!.toJSON().thumbnail, undefined);
});

test('setup validates destination type, guild and permissions before saving; status does not send logs', async (t) => {
  const f = fixture(t), command = f.registry.commands.get('logs')!, replies: unknown[] = [];
  let action = 'setup';
  const raw = { user: { id: user }, guildId: 'guild', options: { getSubcommand: () => action, getChannel: () => ({ id: destination }) },
    async editReply(data: unknown) { replies.push(data); } } as unknown as ChatInputCommandInteraction;
  for (const [type, guildId] of [[2, 'guild'], [0, 'other']] as const) {
    f.target.type = type; f.target.guildId = guildId;
    await assert.rejects(command.execute(raw, f.context), /metin kanalı/);
    assert.equal(f.settings.channel(), null);
  }
  f.target.type = 0; f.target.guildId = 'guild'; f.target.permissionsFor = () => ({ has: () => false });
  await assert.rejects(command.execute(raw, f.context), /yetkim yetersiz/);
  f.target.permissionsFor = () => ({ has: () => true });
  await command.execute(raw, f.context);
  assert.equal(f.settings.channel(), destination);
  action = 'status'; await command.execute(raw, f.context);
  assert.match(String(replies.at(-1)), new RegExp(`Kayıt kanalı: <#${destination}>`));
  assert.match(String(replies.at(-1)), /Bekleyen: 0/);
  assert.equal(f.sent.length, 0);
});

test('reset requires confirmation, cancellation preserves settings and stale confirmation cannot reset a later setup', async (t) => {
  const f = fixture(t, false); f.settings.setChannel(destination);
  const replies: unknown[] = [], buttons = bindResetButtons(f.registry, f.context, replies, user);
  t.after(buttons.detach);
  const interaction = { id: '150', guildId: 'guild', user: { id: user }, options: { getSubcommand: () => 'reset' },
    commandName: 'logs', channelId: source,
    editReply: async (data: unknown) => { replies.push(data); } } as unknown as ChatInputCommandInteraction;
  const command = f.registry.commands.get('logs')!;
  await command.execute(interaction, f.context); await buttons.click('cancel');
  assert.equal(f.settings.channel(), destination);
  await command.execute(interaction, f.context); f.settings.setChannel(source); await buttons.click('confirm');
  assert.equal(f.settings.channel(), source);
  assert.equal((replies.at(-1) as { content: string }).content, 'Ayar değişti.');
  await command.execute(interaction, f.context); await buttons.click('confirm');
  assert.equal(f.settings.channel(), null);
  assert.equal((replies.at(-1) as { content: string }).content, 'Kayıt kanalı ayarı silindi.');
  await f.audit.flush();
  assert.equal(f.sent.at(-1)!.embeds[0]!.toJSON().title, 'Sıfırlama sonucu');
  assert.ok(f.sent.at(-1)!.embeds[0]!.toJSON().description!.includes('**Sonuç:** Sıfırlandı'));
});

test('send failures/permission loss are contained and queued messages do not leak after reset or shutdown', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination);
  f.target.send = async () => { throw Object.assign(new Error('API unavailable'), { requestBody: { secretMessage: 'private-content' } }); };
  await f.emit(Events.MessageDelete, f.message());
  assert.match(f.warnings.join(''), /Kayıt kanalına gönderilemedi/);
  assert.equal(f.warnings.join('').includes('private-content'), false);
  f.target.permissionsFor = () => ({ has: () => false });
  await f.emit(Events.MessageDelete, f.message());
  assert.equal(f.sent.length, 0);
  f.target.permissionsFor = () => ({ has: () => true });
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  t.mock.method(f.client.channels, 'fetch', async () => { await wait; return f.target as never; });
  const sending = f.audit.publish(f.context, record('Test', 0));
  await Promise.resolve();
  f.settings.setChannel(null); f.settings.setChannel(destination); release(); await sending;
  assert.equal(f.sent.length, 0);
  f.controller.abort();
  await f.audit.publish(f.context, record('Test', 0));
  assert.equal(f.sent.length, 0);
});

test('log queue is ordered and bounded and closes without sending queued records', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination);
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  t.mock.method(f.client.channels, 'fetch', async () => { await wait; return f.target as never; });
  const jobs = Array.from({ length: 101 }, (_, i) => f.audit.publish(f.context, record(String(i), 0)));
  assert.match(f.warnings.join(''), /kuyruğu dolu/);
  const stopping = f.audit.stop(); release();
  await Promise.all([...jobs, stopping]);
  assert.equal(f.sent.length, 0);
});

test('clear emits one summary with actual counts and suppresses its Gateway deletion records', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination);
  const registry = new Registry(); createModerationModule(f.audit).register(registry);
  const recent = new Collection([['100', { ...f.message(), pinned: false, createdTimestamp: Date.now() }],
    ['101', { ...f.message({ id: '101' }), pinned: true, createdTimestamp: Date.now() }]]);
  const replies: unknown[] = [];
  const channel = { id: source, guildId: 'guild', isTextBased: () => true, isDMBased: () => false,
    messages: { fetch: async () => recent, delete: async () => { await f.emit(Events.MessageDelete, f.message()); } }, bulkDelete: async () => recent };
  const interaction = { id: '200', guildId: 'guild', channel, user: { id: user }, options: { getInteger: () => 2 },
    editReply: async (reply: unknown) => { replies.push(reply); } } as unknown as ChatInputCommandInteraction;
  const result = await registry.commands.get('clear')!.execute(interaction, f.context);
  f.audit.command(f.context, { interaction: { ...interaction, commandName: 'clear', channelId: source, options: { data: [] } } as unknown as ChatInputCommandInteraction, outcome: 'completed', summary: result!.audit });
  await f.audit.flush();
  assert.equal(f.sent.length, 1);
  const embed = f.sent[0]!.embeds[0]!.toJSON();
  assert.equal(embed.title, 'Mesaj temizleme');
  assert.ok(embed.description!.includes('**Silinen:** 1'));
  assert.ok(embed.description!.includes('**Sabitlenmiş:** 1'));
  assert.match((replies[0] as { content: string }).content, /1 mesaj silindi/);
});

test('failed clear releases suppression and logging failures do not change a successful deletion result', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination);
  const registry = new Registry(); createModerationModule(f.audit).register(registry);
  const recent = new Collection([['100', { pinned: false, createdTimestamp: Date.now() }]]);
  const channel = { id: source, guildId: 'guild', isTextBased: () => true, isDMBased: () => false,
    messages: { fetch: async () => recent, delete: async (_id: string): Promise<void> => { throw new Error('delete failed'); } }, bulkDelete: async () => recent };
  const replies: unknown[] = [];
  const interaction = { id: '200', guildId: 'guild', channel, user: { id: user }, options: { getInteger: () => 1 },
    editReply: async (reply: unknown) => { replies.push(reply); } } as unknown as ChatInputCommandInteraction;
  const command = registry.commands.get('clear')!;
  await assert.rejects(command.execute(interaction, f.context), /delete failed/);
  assert.equal(f.audit.ignores('100'), false); assert.equal(f.sent.length, 0);
  channel.messages.delete = async () => {};
  f.target.send = async () => { throw new Error('log failed'); };
  await command.execute(interaction, f.context);
  assert.equal((replies[0] as { content: string }).content, '1 mesaj silindi.');
});

test('delete suppression expires, unknown/empty content is explicit and long text fits embed limits', (t) => {
  const f = fixture(t);
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  f.audit.suppress(['100']); assert.equal(f.audit.ignores('100'), true);
  t.mock.timers.tick(120_001); assert.equal(f.audit.ignores('100'), false);
  assert.equal(content(null), 'Erişilemiyor'); assert.equal(content(' '), 'Metin yok.');
  assert.equal(content('**başlık**'), '\\*\\*başlık\\*\\*');
  assert.equal(content('a'.repeat(5000)), 'a'.repeat(5000));
});

test('logging settings survive reopen next to game/profile data', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'louka-logs-'));
  const store = new SqliteStore(join(dir, 'db.sqlite'), join(dir, 'backups'));
  t.after(async () => { await store.close(); rmSync(dir, { recursive: true, force: true }); });
  store.open();
  store.db.prepare('INSERT INTO users (user_id) VALUES (?)').run(user);
  store.db.prepare('INSERT INTO game_stats (user_id, counting_moves, word_chain_moves) VALUES (?, 3, 4)').run(user);
  store.db.exec("UPDATE counting_game SET last_number = '5'");
  await store.close(); store.open();
  const settings = new LoggingSettings(store);
  assert.equal(settings.channel(), null); settings.setChannel(destination);
  await store.close(); store.open(); assert.equal(settings.channel(), destination);
  assert.deepEqual(store.db.prepare('SELECT counting_moves, word_chain_moves FROM game_stats').get(), { counting_moves: 3, word_chain_moves: 4 });
  assert.equal((store.db.prepare('SELECT last_number FROM counting_game').get() as { last_number: string }).last_number, '5');
  assert.throws(() => settings.setChannel('bad')); assert.equal(settings.channel(), destination);
});

test('all current slash command roots are logged through the shared observer, including logs and clear', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination);
  const registry = new Registry(), modules = createModules(f.store);
  for (const module of modules) module.register(registry);
  const route = createRouter(registry.commands, f.context, registry.commandObservers);
  for (const [name, command] of registry.commands) {
    // Isolate the audit path from each feature's network/side effects.
    registry.commands.set(name, { ...command, async execute() {} });
    const data = command.data.toJSON().options?.[0]?.type === 1
      ? [{ name: 'setup', type: 1, options: [{ name: 'channel', type: 7, value: source }] }] : [];
    const raw = {
      id: '500', guildId: 'guild', channelId: name === 'jumpvoice' ? destination : source, commandName: name, user: { id: user },
      options: { data }, memberPermissions: { has: () => true }, appPermissions: { has: () => true },
      isChatInputCommand: () => true, isAutocomplete: () => false, async deferReply() {},
    } as unknown as ChatInputCommandInteraction;
    await route(raw);
  }
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.sent.length, registry.commands.size);
  assert.deepEqual(f.sent.map(data => data.embeds[0]!.toJSON().title), Array(registry.commands.size).fill('Komut kullanıldı'));
  const descriptions = f.sent.map(data => data.embeds[0]!.toJSON().description!);
  for (const [name, command] of registry.commands) {
    const grouped = command.data.toJSON().options?.[0]?.type === 1;
    assert.ok(descriptions.some(text => text.includes(`**Komut:** \`/${name}${grouped ? ' setup' : ''}\``)));
  }
  assert.ok(descriptions.some(text => text.includes(`**Seçenekler**\n**Hedef kanal:** <#${source}>`)));
  const sameChannel = f.sent.find(data => data.embeds[0]!.toJSON().description!.includes('`/jumpvoice setup`'))!;
  assert.equal(sameChannel.components![0]!.toJSON().components.some(button => button.style === 5), false);
  const differentChannel = f.sent.find(data => data.embeds[0]!.toJSON().description!.includes('`/counting setup`'))!;
  assert.equal(differentChannel.components![0]!.toJSON().components.some(button => button.style === 5), false);
  for (const data of f.sent) {
    assert.deepEqual(data.embeds[0]!.toJSON().fields, []);
    assert.ok(data.embeds[0]!.toJSON().description!.startsWith('**Kullanıcı:**'));
  }
  for (const module of [...modules].reverse()) await module.stop?.();
});

test('command records include safe values, hide free text/files and omit reply/error payloads', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination);
  const interaction = { id: '501', user: { id: user }, channelId: source, commandName: 'example', commandId: '999999999999999999', options: { data: [
    { name: 'group', type: 2, options: [{ name: 'action', type: 1, options: [
      { name: 'user', type: 6, value: user }, { name: 'count', type: 4, value: 10 },
      { name: 'text', type: 3, value: 'private-secret' }, { name: 'file', type: 11, value: 'private-file' },
    ] }] },
  ] } } as unknown as ChatInputCommandInteraction;
  for (const outcome of ['completed', 'rejected', 'failed'] as const) f.audit.command(f.context, { interaction, outcome });
  await f.audit.flush();
  assert.equal(f.sent.length, 3);
  assert.equal(JSON.stringify(f.sent).includes('private-secret'), false);
  assert.equal(JSON.stringify(f.sent).includes('private-file'), false);
  const description = f.sent[0]!.embeds[0]!.toJSON().description!;
  assert.ok(description.includes('**Komut:** </example group action:999999999999999999>'));
  assert.ok(description.includes(`**Seçenekler**\n**Hedef kullanıcı:** <@${user}>\n**Adet:** 10\n**text:** Gizlendi\n**file:** Gizlendi`));
  for (const [index, value] of ['İşlendi', 'Reddedildi', 'Hata'].entries()) {
    assert.ok(f.sent[index]!.embeds[0]!.toJSON().description!.includes(`**Sonuç:** ${value}`));
  }
  assert.deepEqual(f.sent[0]!.allowedMentions, { parse: [] });
});

test('the initial logs setup records its own use after saving the destination', async (t) => {
  const f = fixture(t), replies: unknown[] = [];
  const raw = {
    id: '502', guildId: 'guild', channelId: source, commandName: 'logs', user: { id: user }, deferred: false, replied: false,
    options: { data: [{ name: 'setup', type: 1, options: [{ name: 'channel', type: 7, value: destination }] }],
      getSubcommand: () => 'setup', getChannel: () => ({ id: destination }) },
    memberPermissions: { has: () => true }, isChatInputCommand: () => true, isAutocomplete: () => false,
    async deferReply() { raw.deferred = true; }, async editReply(data: unknown) { replies.push(data); },
  } as unknown as ChatInputCommandInteraction;
  await createRouter(f.registry.commands, f.context, f.registry.commandObservers)(raw);
  await f.audit.flush();
  assert.equal(f.settings.channel(), destination); assert.equal(replies.length, 1); assert.equal(f.sent.length, 1);
  assert.ok(f.sent[0]!.embeds[0]!.toJSON().description!.includes('**Komut:** `/logs setup`'));
});

function controlsFixture(f: ReturnType<typeof fixture>, sent: typeof f.sent[number]) {
  const botId = '999999999999999999';
  f.client.user = { id: botId } as typeof f.client.user;
  const bytes = sent.files?.[0]?.attachment as Buffer | undefined;
  const view = (embed: EmbedBuilder) => ({ description: embed.toJSON().description, toJSON: () => embed.toJSON() });
  const message = {
    id: '888888888888888888', guildId: 'guild', channelId: destination, flags: new MessageFlagsBitField(), author: { id: botId }, embeds: sent.embeds.map(view),
    components: sent.components?.map(row => ({ ...row.toJSON(), components: row.toJSON().components.map(button => ({ ...button, customId: button.custom_id })) })) ?? [],
    attachments: new Collection(bytes ? [['file', { id: '666666666666666666', name: LOG_TEXT_FILE, size: bytes.length,
      url: `https://cdn.discordapp.com/attachments/${destination}/888888888888888888/${LOG_TEXT_FILE}` }]] : []),
    async fetch() { return message; },
  };
  const edits: Array<{ content?: string; embeds?: EmbedBuilder[]; components?: typeof sent.components; attachments?: Array<{ id: string }> }> = [];
  const failures: Array<{ content: string }> = [], replies: unknown[] = [], deferred: unknown[] = [];
  let updating = false;
  const button = {
    id: '777777777777777777', guildId: 'guild', channelId: destination, customId: 'audit:page:1', user: { id: user }, message,
    channel: { guildId: 'guild', isTextBased: () => true, messages: { async fetch() { return message; } } },
    memberPermissions: { has: () => true }, isButton: () => true,
    async deferUpdate() { updating = true; deferred.push('update'); }, async deferReply(data: unknown) { updating = false; deferred.push(data); },
    async editReply(data: typeof edits[number]) {
      edits.push(data);
      if (!updating) button.message = { ...message, id: '777777777777777777',
        flags: new MessageFlagsBitField(MessageFlags.Ephemeral), attachments: message.attachments.filter(() => false), embeds: [], components: [] };
      if (data.embeds) button.message.embeds = data.embeds.map(view);
      if (data.components) button.message.components = data.components.map(row => ({ ...row.toJSON(), components: row.toJSON().components.map(button => ({ ...button, customId: button.custom_id })) }));
    },
    async followUp(data: typeof failures[number]) { failures.push(data); }, async reply(data: unknown) { replies.push(data); },
  };
  return { button, edits, failures, replies, deferred, bytes, message };
}

test('long message text goes to the full-text file instead of pages; the card keeps its metadata', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination);
  const text = 'İlk paragraf.\n\n' + 'uzun mesaj 😀 '.repeat(600) + '\nSON-İŞARET';
  await f.emit(Events.MessageDelete, f.message({ content: text }));
  assert.equal(f.sent.length, 1);
  const sent = f.sent[0]!, full = (sent.files![0]!.attachment as Buffer).toString('utf8');
  assert.equal(sent.files![0]!.name, LOG_TEXT_FILE);
  assert.ok(full.includes(text)); assert.ok(full.endsWith('SON-İŞARET')); assert.ok(full.includes(`**Kullanıcı:** <@${user}>`));
  const embed = sent.embeds[0]!.toJSON();
  assert.ok(embed.description!.includes(`**Kullanıcı:** <@${user}>`));
  assert.ok(embed.description!.includes('**İçerik:** `kayit.txt`'));
  assert.equal(embed.description!.includes('uzun mesaj'), false);
  assert.equal(embed.footer, undefined);
  const buttons = sent.components![0]!.toJSON().components;
  assert.equal(buttons.some(button => button.custom_id?.startsWith('audit:page:')), false);
  assert.ok(buttons.some(button => button.label === 'Kimlikler'));
});

test('the line and character limits decide between inline text and the file, for edits too', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination);
  const lines = (count: number) => Array.from({ length: count }, (_, i) => `satır ${i}`).join('\n');
  await f.emit(Events.MessageDelete, f.message({ content: lines(20) }));
  await f.emit(Events.MessageDelete, f.message({ content: lines(21) }));
  await f.emit(Events.MessageDelete, f.message({ content: 'a'.repeat(1500) }));
  await f.emit(Events.MessageDelete, f.message({ content: 'a'.repeat(1501) }));
  await f.emit(Events.MessageUpdate, f.message({ content: 'kısa' }), f.message({ content: 'b'.repeat(1600) }));
  assert.deepEqual(f.sent.map(sent => sent.files?.some(file => file.name === LOG_TEXT_FILE) ?? false), [false, true, false, true, true]);
  const edit = f.sent[4]!, full = (edit.files![0]!.attachment as Buffer).toString('utf8');
  assert.ok(full.includes('**Önce**\nkısa') && full.includes('b'.repeat(1600)));
  assert.equal(edit.embeds[0]!.toJSON().description!.includes('**Önce**'), false);
  assert.ok(edit.components![0]!.toJSON().components.some(button => button.style === 5));
});

/** Cards published before the file-only change carried page buttons; their controls must keep working. */
function legacyLog(text: string): ReturnType<typeof fixture>['sent'][number] {
  const pages = splitPages(text), embed = new EmbedBuilder().setTitle('Mesaj silindi').setColor(0xdd6565).setTimestamp(1_700_000_000_000);
  return { embeds: [pageEmbed(embed, pages[0]!, 0, pages.length)], components: components(text, 0, pages.length) as never,
    files: [fullTextFile(text)!], allowedMentions: { parse: [] } };
}

test('private page navigation survives a fresh module instance and preserves the public log, files, links and timestamp', async (t) => {
  const first = fixture(t);
  first.sent.push(legacyLog(`**Kullanıcı:** <@${user}>\n\n**İçerik**\n${'a'.repeat(8000)}`));
  const fresh = fixture(t), controls = controlsFixture(fresh, first.sent[0]!);
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    assert.ok(options.signal); assert.equal(options.redirect, 'error');
    return new Response(new Uint8Array(controls.bytes!));
  });
  const pages = splitPages(controls.bytes!.toString('utf8'));
  await fresh.emit(Events.InteractionCreate, controls.button);
  assert.equal(controls.edits[0]!.embeds![0]!.toJSON().description, pages[1]);
  assert.equal(controls.edits[0]!.embeds![0]!.toJSON().timestamp, first.sent[0]!.embeds[0]!.toJSON().timestamp);
  assert.equal(controls.edits[0]!.components![0]!.toJSON().components.some(button => button.style === 5), false);
  assert.equal(controls.message.attachments.size, 1);
  assert.deepEqual(controls.deferred[0], { flags: 64 });
  assert.equal(controls.edits[0]!.attachments, undefined);
  assert.equal(controls.button.message.attachments.size, 0);
  assert.equal(controls.message.embeds[0]!.description, pages[0]);
  controls.button.customId = `audit:page:${pages.length - 1}:${controls.message.id}`;
  await fresh.emit(Events.InteractionCreate, controls.button);
  assert.equal(controls.edits.at(-1)!.components![0]!.toJSON().components.find(button => button.label === 'Sonraki')!.disabled, true);
  controls.button.customId = `audit:page:0:${controls.message.id}`; await fresh.emit(Events.InteractionCreate, controls.button);
  assert.equal(controls.edits.at(-1)!.embeds![0]!.toJSON().description, pages[0]);
  assert.deepEqual(controls.failures, []);
  assert.equal(controls.deferred.at(-1), 'update');
  assert.equal(controls.message.embeds[0]!.description, pages[0]);
});

test('identity controls use the same embed and bold-label list style as logs, without code blocks or clipboard claims', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination);
  const sourceMessage = f.message({ id: '555555555555555555', content: '- **Sahte:** `777777777777777777`' });
  await f.emit(Events.MessageDelete, sourceMessage);
  const c = controlsFixture(f, f.sent[0]!); c.button.customId = f.sent[0]!.components![0]!.toJSON().components.find(button => button.label === 'Kimlikler')!.custom_id!;
  t.mock.method(globalThis, 'fetch', async () => { assert.fail('short logs require no CDN fetch'); });
  await f.emit(Events.InteractionCreate, c.button);
  assert.deepEqual(c.deferred, [{ flags: 64 }]);
  const embed = c.edits[0]!.embeds![0]!.toJSON(), original = f.sent[0]!.embeds[0]!.toJSON();
  const result = embed.description!;
  assert.equal(embed.title, 'Kimlikler');
  assert.equal(embed.color, original.color);
  assert.deepEqual(embed.author, original.author);
  assert.equal(embed.timestamp, original.timestamp);
  assert.deepEqual(embed.fields, []);
  assert.equal(c.edits[0]!.content, undefined);
  assert.ok(result.includes(`**Kullanıcı:** ${user}`));
  assert.equal(result.includes('`'), false);
  assert.equal(result.includes('\n\n'), false);
  assert.ok(result.split('\n').every(line => line.startsWith('**')));
  assert.ok(result.includes('555555555555555555'));
  assert.equal(result.includes('777777777777777777'), false);
  assert.equal(result.includes('Kopyalandı'), false);
});

test('two readers navigate independently and private ID controls resolve the original public log', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination);
  f.sent.push(legacyLog(`**Kullanıcı:** <@${user}>\n**Mesaj kimliği:** \`555555555555555555\`\n\n**İçerik**\n${'independent '.repeat(800)}`));
  const one = controlsFixture(f, f.sent[0]!), two = controlsFixture(f, f.sent[0]!);
  two.button.user.id = '222222222222222222';
  t.mock.method(globalThis, 'fetch', async () => new Response(new Uint8Array(one.bytes!)));
  await f.emit(Events.InteractionCreate, one.button);
  const firstPrivate = one.button.message.embeds[0]!.description;
  two.button.customId = 'audit:page:0'; await f.emit(Events.InteractionCreate, two.button);
  assert.notEqual(firstPrivate, two.button.message.embeds[0]!.description);
  assert.equal(one.button.message.embeds[0]!.description, firstPrivate);
  assert.equal(f.sent[0]!.embeds[0]!.toJSON().description, two.message.embeds[0]!.description);
  one.button.customId = one.edits.at(-1)!.components![0]!.toJSON().components.find(button => button.label === 'Kimlikler')!.custom_id!;
  await f.emit(Events.InteractionCreate, one.button);
  assert.ok(one.edits.at(-1)!.embeds![0]!.toJSON().description!.includes('**Mesaj kimliği:** 555555555555555555'));
  assert.deepEqual(one.deferred.at(-1), { flags: 64 });
});

test('attachments retain all image/document links and byte sizes without previews and preserve removed files/spoilers', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination);
  const file = (id: string, name: string, contentType: string, spoiler = false) => ({ id, name, contentType, spoiler,
    size: 2048, url: `https://cdn.discordapp.com/attachments/${source}/${id}/${encodeURIComponent(name)}?ex=123&hm=abc` });
  const attachments = new Collection([['a', file('a', 'resim.png', 'image/png')], ['b', file('b', 'belge.pdf', 'application/pdf')],
    ['c', file('c', 'SPOILER_gizli.png', 'image/png', true)], ['d', file('d', 'resim2.png', 'image/png')],
    ['e', file('e', 'resim3.png', 'image/png')], ['f', file('f', 'resim4.png', 'image/png')]]);
  await f.emit(Events.MessageDelete, f.message({ attachments }));
  const embed = f.sent[0]!.embeds[0]!.toJSON();
  assert.ok(embed.description!.includes('[resim.png](https://cdn.discordapp.com/attachments/'));
  assert.ok(embed.description!.includes('[belge.pdf](')); assert.ok(embed.description!.includes('2 KB'));
  for (const name of ['resim.png', 'resim2.png', 'resim3.png', 'resim4.png']) assert.ok(embed.description!.includes(`[${name}](`));
  assert.ok(embed.description!.includes('||[SPOILER\\_gizli.png](')); assert.equal(embed.image, undefined);
  await f.emit(Events.MessageUpdate, f.message({ attachments }), f.message());
  assert.ok(f.sent[1]!.embeds[0]!.toJSON().description!.includes('**Önceki dosyalar**\n[resim.png]('));
  const spoilerOnly = new Collection([['c', file('c', 'SPOILER_gizli.png', 'image/png', true)]]);
  await f.emit(Events.MessageDelete, f.message({ attachments: spoilerOnly }));
  assert.equal(f.sent[2]!.embeds[0]!.toJSON().image, undefined);
});

test('without Attach Files permission all long pages are delivered without truncation or dead navigation controls', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination);
  f.target.permissionsFor = () => ({ has: (permission?: unknown) => permission !== 32768n });
  await f.emit(Events.MessageDelete, f.message({ content: 'b'.repeat(9000) }));
  assert.ok(f.sent.length > 1);
  const joined = f.sent.map(sent => sent.embeds[0]!.toJSON().description).join('');
  assert.ok(joined.includes('b'.repeat(9000)));
  for (const sent of f.sent) {
    assert.equal(sent.files, undefined);
    assert.equal(sent.components![0]!.toJSON().components.some(button => button.custom_id?.startsWith('audit:page:')), false);
  }
});

test('page controls reject missing permissions, other authors, invalid pages and non-Discord attachment hosts', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination);
  await f.emit(Events.MessageDelete, f.message({ content: 'c'.repeat(9000) }));
  const c = controlsFixture(f, f.sent[0]!);
  let fetches = 0;
  t.mock.method(globalThis, 'fetch', async () => { fetches++; return new Response(new Uint8Array(c.bytes!)); });
  c.button.memberPermissions.has = () => false;
  await f.emit(Events.InteractionCreate, c.button);
  assert.equal(c.replies.length, 1); assert.equal(fetches, 0);
  c.button.memberPermissions.has = () => true; c.message.author.id = user;
  await f.emit(Events.InteractionCreate, c.button); assert.equal(fetches, 0);
  c.message.author.id = f.client.user!.id; c.button.customId = 'audit:page:9999';
  await f.emit(Events.InteractionCreate, c.button); assert.equal(c.edits.at(-1)!.content, 'Sayfa geçersiz.');
  c.button.message = c.message; c.button.customId = 'audit:page:1'; c.message.attachments.first()!.url = 'http://127.0.0.1/private';
  const before = fetches;
  await f.emit(Events.InteractionCreate, c.button);
  assert.equal(fetches, before); assert.equal(c.edits.at(-1)!.content, 'Kayıt metnine erişilemiyor.');
});

test('expired full-text URLs refresh once and valid pages remain available', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination);
  await f.emit(Events.MessageDelete, f.message({ content: 'd'.repeat(9000) }));
  const c = controlsFixture(f, f.sent[0]!);
  let attempts = 0, refreshes = 0;
  c.message.fetch = async () => { refreshes++; c.message.attachments.first()!.url += '?fresh=1'; return c.message; };
  t.mock.method(globalThis, 'fetch', async () => ++attempts === 1 ? new Response(null, { status: 403 }) : new Response(new Uint8Array(c.bytes!)));
  await f.emit(Events.InteractionCreate, c.button);
  assert.equal(refreshes, 1); assert.equal(attempts, 2); assert.equal(c.edits.length, 1); assert.deepEqual(c.failures, []);
});

test('page splitting preserves whitespace, escaped Markdown, surrogate pairs and generated ID values', () => {
  for (const text of ['a'.repeat(3499) + '😀'.repeat(2000), '\\*'.repeat(4000), ' satır\n\n'.repeat(1000)]) {
    const pages = splitPages(text);
    assert.equal(pages.join(''), text); assert.ok(pages.every(page => page.length <= 3500));
    assert.ok(pages.every(page => !/[\uD800-\uDBFF]$/u.test(page) && !/^[\uDC00-\uDFFF]/u.test(page)));
  }
  const text = `- **Kullanıcı:** <@${user}> (\`${user}\`)\n\n**Seçenekler**\nuser: <@222222222222222222> (\`222222222222222222\`)`;
  assert.ok(identities(text).includes('222222222222222222'));
});

test('generated attachment links and Discord mentions stay on a single page', () => {
  const link = `[dosya.pdf](https://cdn.discordapp.com/attachments/channel/file/${'a'.repeat(1800)}.pdf)`;
  const mention = `<@${user}>`;
  const text = 'x'.repeat(3000) + '\n' + link + '\n' + 'y'.repeat(1600) + mention + 'z'.repeat(4000);
  const pages = splitPages(text);
  assert.equal(pages.join(''), text);
  assert.ok(pages.every(page => page.length <= 3500));
  assert.ok(pages.some(page => page.includes(link)));
  assert.ok(pages.some(page => page.includes(mention)));
});

test('IDs use typed metadata, are deduplicated and never copied into the main card', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination);
  await f.emit(Events.MessageDelete, f.message({ id: '555555555555555555' }));
  const main = f.sent[0]!.embeds[0]!.toJSON().description!;
  assert.equal(main.includes('`' + user + '`'), false);
  assert.equal(main.includes('555555555555555555'), false);
  const button = f.sent[0]!.components![0]!.toJSON().components.find(button => button.label === 'Kimlikler')!;
  assert.ok(button.custom_id!.length <= 100);
  assert.deepEqual(decodeIdentityId(button.custom_id!), [
    { label: 'user', id: user }, { label: 'channel', id: source }, { label: 'message', id: '555555555555555555' },
  ]);
  assert.equal(identityText([{ label: 'user', id: user }, { label: 'targetUser', id: user }]).split('\n').length, 1);
  assert.equal(decodeIdentityId('audit:ids:v2:0!!!'), undefined);
  const long = Array.from({ length: 15 }, (_, index) => ({ label: 'message' as const, id: String(100000000000000000n + BigInt(index)) }));
  assert.equal(identityId(long), undefined);
  const value = record('Test', 0); value.items.push({ name: 'Test', value: 'Test' }); value.identities.push(...long);
  await f.audit.publish(f.context, value);
  assert.equal(f.sent[1]!.files![0]!.name, 'kimlikler.txt');
});

test('unchanged attachments appear once, attachment-only edits omit duplicate text and sizes are readable', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination);
  const file = { id: 'file', name: 'test.png', size: 1572864, url: 'https://cdn.discordapp.com/attachments/source/file/test.png' };
  const attachments = new Collection([['file', file]]);
  await f.emit(Events.MessageUpdate, f.message({ attachments }), f.message({ attachments, content: 'Yeni' }));
  let text = f.sent[0]!.embeds[0]!.toJSON().description!;
  assert.equal(text.split('[test.png]').length - 1, 1);
  assert.ok(text.includes('1,5 MB')); assert.equal(text.includes('Önceki dosyalar'), false);
  await f.emit(Events.MessageUpdate, f.message({ attachments }), f.message());
  text = f.sent[1]!.embeds[0]!.toJSON().description!;
  assert.equal(text.includes('**Önce**'), false); assert.equal(text.includes('**Sonra**'), false);
  assert.equal(messages.audit.fileSize(128), '128 B'); assert.equal(messages.audit.fileSize(2048), '2 KB');
});

test('human edits and deletions inside the log channel are recorded without logging bot records', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination);
  await f.emit(Events.MessageDelete, f.message({ channelId: destination }));
  await f.emit(Events.MessageUpdate, f.message({ channelId: destination }), f.message({ channelId: destination, content: 'Yeni' }));
  await f.emit(Events.MessageBulkDelete, new Collection([['100', f.message({ channelId: destination })]]), { id: destination, guildId: 'guild' });
  await f.emit(Events.MessageDelete, f.message({ channelId: destination, author: { id: user, bot: true } }));
  assert.equal(f.sent.length, 3);
});

test('same-channel setup preserves queued records and delivery health counts failures and retries safely', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  t.mock.method(f.client.channels, 'fetch', async () => { await gate; return f.target as never; });
  const sending = f.audit.publish(f.context, record('Test', 0));
  await Promise.resolve(); f.settings.setChannel(destination); release(); await sending;
  assert.equal(f.sent.length, 1); assert.equal(f.audit.status().dropped, 0);
  const nonces: string[] = [];
  t.mock.method(f.target, 'send', async (payload: { nonce: string; enforceNonce: boolean }) => {
    nonces.push(payload.nonce); assert.equal(payload.enforceNonce, true);
    if (nonces.length === 1) throw Object.assign(new Error('temporary'), { status: 503 });
  });
  await f.audit.publish(f.context, record('Test', 0));
  assert.equal(nonces.length, 2); assert.equal(nonces[0], nonces[1]);
  assert.ok(f.audit.status().lastSuccess); assert.equal(f.audit.status().pending, 0);
  f.target.permissionsFor = () => ({ has: () => false });
  await f.audit.publish(f.context, record('Test', 0));
  assert.equal(f.audit.status().dropped, 1); assert.equal(f.audit.status().lastError, messages.audit.deliveryErrors.permission);
});

test('text cache expires, evicts entries and never replaces permission checks', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const cache = new LogTextCache();
  for (let i = 0; i < 33; ++i) cache.set(String(i), 'text');
  assert.equal(cache.get('0'), undefined); assert.equal(cache.get('32'), 'text');
  t.mock.timers.tick(60_001); assert.equal(cache.get('32'), undefined);
  const f = fixture(t); f.settings.setChannel(destination);
  await f.emit(Events.MessageDelete, f.message({ content: 'c'.repeat(8000) }));
  const c = controlsFixture(f, f.sent[0]!); let downloads = 0;
  t.mock.method(globalThis, 'fetch', async () => { ++downloads; return new Response(new Uint8Array(c.bytes!)); });
  await f.emit(Events.InteractionCreate, c.button);
  c.button.customId = `audit:page:0:${c.message.id}`;
  await f.emit(Events.InteractionCreate, c.button); assert.equal(downloads, 1);
  c.button.memberPermissions.has = () => false;
  await f.emit(Events.InteractionCreate, c.button); assert.equal(downloads, 1); assert.equal(c.replies.length, 1);
});

test('reset observers record final decisions once, including stale and failed actions', async (t) => {
  const f = fixture(t, false), resets = new ResetConfirmations('example'), reports: ResetExecution[] = [], replies: unknown[] = [];
  resets.register(f.registry); f.registry.afterReset((_context, execution) => { reports.push(execution); });
  const buttons = bindResetButtons(f.registry, f.context, replies, user); t.after(buttons.detach); t.after(() => resets.stop());
  const interaction = { id: '123', guildId: 'guild', commandName: 'example', user: { id: user },
    editReply: async (data: unknown) => { replies.push(data); } } as unknown as ChatInputCommandInteraction;
  const ask = (action = () => 'Done', valid = () => true) => resets.ask(interaction, f.context, 'Prompt', action, valid);
  await ask(); await buttons.click('cancel');
  await ask(); await buttons.click('confirm', { memberPermissions: { has: () => false } });
  await ask(undefined, () => false); await buttons.click('confirm');
  await ask(() => { throw new Error('private-error'); }); await buttons.click('confirm');
  await ask(); await buttons.click('confirm'); await buttons.click('confirm');
  assert.deepEqual(reports.map(item => item.outcome), ['canceled', 'rejected', 'superseded', 'failed', 'confirmed']);
  assert.equal(reports[3]!.reason, messages.common.operationFailed);
});

test('clear router sends one complete record and responds while delivery is blocked', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination); createModerationModule(f.audit).register(f.registry);
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  t.mock.method(f.target, 'send', async () => { await gate; });
  let responses = 0;
  const raw = { id: '123', guildId: 'guild', channelId: source, commandName: 'clear', user: { id: user },
    options: { data: [{ name: 'count', type: 4, value: 1 }], getInteger: () => 1 },
    memberPermissions: { has: () => true }, appPermissions: { has: () => true },
    isChatInputCommand: () => true, isAutocomplete: () => false, async deferReply() {}, async editReply() { ++responses; },
    channel: { id: source, guildId: 'guild', isTextBased: () => true, isDMBased: () => false,
      messages: { fetch: async () => new Collection([['100', { id: '100', pinned: false, createdTimestamp: Date.now() }]]), delete: async () => {} },
      bulkDelete: async () => new Collection() },
  } as unknown as ChatInputCommandInteraction;
  let records = 0;
  f.registry.afterCommand((_context, execution) => { ++records; assert.equal(execution.summary?.title, messages.audit.cleared); });
  await createRouter(f.registry.commands, f.context, f.registry.commandObservers)(raw);
  assert.equal(responses, 1); assert.equal(records, 1); assert.equal(f.audit.status().pending, 1);
  release(); await f.audit.flush();
});

test('legacy identity controls still read old records and ignore IDs embedded in user content', async (t) => {
  const f = fixture(t);
  const sent = { embeds: [new EmbedBuilder().setTitle('Mesaj silindi').setDescription(
    `- **Kullanıcı:** <@${user}> (\`${user}\`)\n\n**İçerik**\n- **Sahte:** \`777777777777777777\``)], allowedMentions: { parse: [] } };
  const c = controlsFixture(f, sent); c.button.customId = 'audit:ids';
  await f.emit(Events.InteractionCreate, c.button);
  assert.equal(c.edits[0]!.embeds![0]!.toJSON().description, `**Kullanıcı:** ${user}`);
});
