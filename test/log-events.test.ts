import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { AuditLogEvent, AutoModerationActionType, Client, Collection, Events, GatewayIntentBits, PermissionFlagsBits, type ChatInputCommandInteraction } from 'discord.js';
import { SqliteStore } from '../src/storage/database.js';
import { createLoggingModule } from '../src/modules/logging/index.js';
import { LoggingSettings } from '../src/modules/logging/settings.js';
import { AuditLogService, content } from '../src/modules/logging/service.js';
import { DeleteAttribution, InviteTracker, auditEntryRecord, autoModRecord, voiceRecord, type AuditEntryLike } from '../src/modules/logging/events.js';
import { decodeIdentityId, identityId, recordText } from '../src/modules/logging/record.js';
import { Registry } from '../src/core/registry.js';
import { TaskGroup } from '../src/core/tasks.js';
import { createLogger } from '../src/core/logger.js';
import type { ExecutionContext } from '../src/core/contracts.js';

const destination = '333333333333333333', user = '111111111111111111', mod = '222222222222222222', bot = '999999999999999999';
const role = '444444444444444444', channel = '555555555555555555';

function entry(overrides: Partial<AuditEntryLike>): AuditEntryLike {
  return { action: AuditLogEvent.MemberKick, executorId: mod, executor: { id: mod, username: 'Yetkili' }, targetId: user,
    reason: null, changes: [], extra: null, createdTimestamp: 1_700_000_000_000, ...overrides };
}
const text = (value: ReturnType<typeof auditEntryRecord>) => value ? recordText(value) : '';

test('audit entries show the executor, target and reason; entries by the bot itself are left to command records', () => {
  const kick = auditEntryRecord(entry({ reason: 'kural' }), bot, 'guild')!;
  assert.equal(kick.title, 'Üye atıldı');
  assert.equal(kick.category, 'moderation');
  assert.equal(text(kick), `**Yetkili:** <@${mod}>\n**Hedef:** <@${user}>\n**Neden:** kural`);
  assert.deepEqual(kick.identities.map(value => value.label), ['executor', 'targetUser']);
  assert.equal(kick.actor?.name, 'Yetkili');
  assert.equal(auditEntryRecord(entry({ executorId: bot }), bot, 'guild'), null);
  assert.equal(auditEntryRecord(entry({ action: AuditLogEvent.IntegrationCreate }), bot, 'guild'), null);
});

test('updates list only labeled changes and are skipped when only structural fields such as position changed', () => {
  assert.equal(auditEntryRecord(entry({ action: AuditLogEvent.ChannelUpdate, targetId: channel,
    changes: [{ key: 'position', old: 1, new: 2 }] }), bot, 'guild'), null);
  const updated = auditEntryRecord(entry({ action: AuditLogEvent.ChannelUpdate, targetId: channel, changes: [
    { key: 'name', old: 'genel', new: 'sohbet' }, { key: 'rate_limit_per_user', old: 0, new: 30 }, { key: 'nsfw', old: false, new: true }] }), bot, 'guild')!;
  assert.equal(updated.category, 'channels');
  assert.match(text(updated), /\*\*Ad:\*\* genel → sohbet/);
  assert.match(text(updated), /\*\*Yavaş mod:\*\* Kapalı → 30 saniye/);
  assert.match(text(updated), /\*\*Yaş sınırı:\*\* Hayır → Evet/);
  const created = auditEntryRecord(entry({ action: AuditLogEvent.ChannelCreate, targetId: channel,
    changes: [{ key: 'name', new: 'duyuru' }, { key: 'type', new: 5 }] }), bot, 'guild')!;
  assert.match(text(created), /\*\*Ad:\*\* duyuru\n\*\*Tür:\*\* Duyuru/);
});

test('role and channel permission changes are translated into granted, revoked, allowed and denied lists', () => {
  const before = PermissionFlagsBits.SendMessages | PermissionFlagsBits.KickMembers, after = PermissionFlagsBits.SendMessages | PermissionFlagsBits.BanMembers;
  const roleUpdate = auditEntryRecord(entry({ action: AuditLogEvent.RoleUpdate, targetId: role, changes: [
    { key: 'permissions', old: before.toString(), new: after.toString() }, { key: 'color', old: 0, new: 0xff0000 }] }), bot, 'guild')!;
  assert.match(text(roleUpdate), /\*\*Hedef:\*\* <@&444444444444444444>/);
  assert.match(text(roleUpdate), /\*\*Renk:\*\* #000000 → #ff0000/);
  assert.match(text(roleUpdate), /\*\*Verilen yetkiler:\*\* Üyeleri Yasakla/);
  assert.match(text(roleUpdate), /\*\*Alınan yetkiler:\*\* Üyeleri At/);
  const overwrite = auditEntryRecord(entry({ action: AuditLogEvent.ChannelOverwriteUpdate, targetId: channel, extra: { id: role, type: 0 }, changes: [
    { key: 'allow', old: PermissionFlagsBits.SendMessages.toString(), new: '0' },
    { key: 'deny', old: '0', new: PermissionFlagsBits.AddReactions.toString() }] }), bot, 'guild')!;
  // discord.js passes uncached overwrite targets with a string type.
  const member = auditEntryRecord(entry({ action: AuditLogEvent.ChannelOverwriteCreate, targetId: channel, extra: { id: user, type: '1' },
    changes: [{ key: 'deny', new: PermissionFlagsBits.SendMessages.toString() }] }), bot, 'guild')!;
  assert.match(text(member), /\*\*Kullanıcı:\*\* <@111111111111111111>/);
  const roleDelete = auditEntryRecord(entry({ action: AuditLogEvent.RoleDelete, targetId: role,
    changes: [{ key: 'name', old: 'Eski' }, { key: 'permissions', old: after.toString() }] }), bot, 'guild')!;
  assert.equal(text(roleDelete).includes('yetkiler'), false);
  assert.match(text(overwrite), /\*\*Rol:\*\* <@&444444444444444444>/);
  assert.match(text(overwrite), /\*\*Engellenen:\*\* Tepki Ekle/);
  assert.match(text(overwrite), /\*\*Varsayılana dönen:\*\* Mesaj Gönder/);
  const roles = auditEntryRecord(entry({ action: AuditLogEvent.MemberRoleUpdate, changes: [{ key: '$add', new: [{ id: role, name: 'Üye' }] }] }), bot, 'guild')!;
  assert.match(text(roles), /\*\*Eklenen:\*\* <@&444444444444444444>/);
});

test('member updates choose the timeout, nickname or voice title and category', () => {
  const until = '2026-11-22T10:00:00.000Z';
  const timeout = auditEntryRecord(entry({ action: AuditLogEvent.MemberUpdate, changes: [{ key: 'communication_disabled_until', new: until }] }), bot, 'guild')!;
  assert.equal(timeout.title, 'Susturma verildi'); assert.equal(timeout.category, 'moderation');
  assert.match(text(timeout), new RegExp(`<t:${Date.parse(until) / 1000}:f>`));
  const lifted = auditEntryRecord(entry({ action: AuditLogEvent.MemberUpdate, changes: [{ key: 'communication_disabled_until', old: until }] }), bot, 'guild')!;
  assert.equal(lifted.title, 'Susturma kaldırıldı');
  const nick = auditEntryRecord(entry({ action: AuditLogEvent.MemberUpdate, changes: [{ key: 'nick', old: 'a', new: 'b' }] }), bot, 'guild')!;
  assert.equal(nick.category, 'members'); assert.match(text(nick), /\*\*Takma ad:\*\* a → b/);
  const muted = auditEntryRecord(entry({ action: AuditLogEvent.MemberUpdate, changes: [{ key: 'mute', old: false, new: true }] }), bot, 'guild')!;
  assert.equal(muted.category, 'voice');
  assert.equal(auditEntryRecord(entry({ action: AuditLogEvent.MemberUpdate, changes: [{ key: 'avatar_hash', old: 'a', new: 'b' }] }), bot, 'guild'), null);
  const moved = auditEntryRecord(entry({ action: AuditLogEvent.MemberMove, targetId: null, extra: { channel: { id: channel }, count: 3 } }), bot, 'guild')!;
  assert.equal(text(moved), `**Yetkili:** <@${mod}>\n**Kanal:** <#555555555555555555>\n**Üye sayısı:** 3`);
  // Deletions are reported once, by the deletion record that also carries the content.
  assert.equal(auditEntryRecord(entry({ action: AuditLogEvent.MessageDelete, extra: { channel: { id: channel }, count: 2 } }), bot, 'guild'), null);
  assert.equal(auditEntryRecord(entry({ action: AuditLogEvent.MessageBulkDelete, targetId: channel, extra: { count: 20 } }), bot, 'guild'), null);
  const pin = auditEntryRecord(entry({ action: AuditLogEvent.MessagePin, extra: { channel: { id: channel }, messageId: '666666666666666666' } }), bot, 'guild')!;
  assert.equal(pin.messageLink?.url, `https://discord.com/channels/guild/${channel}/666666666666666666`);
});

test('voice records joins, moves and leaves of people but not state toggles, bots or the bot itself', () => {
  const state = (channelId: string | null, isBot = false, id = user) => ({ id, channelId, member: { user: { id, username: 'Deniz', bot: isBot } } });
  assert.equal(voiceRecord(state(null), state(channel), bot)!.title, 'Ses kanalına katıldı');
  assert.equal(voiceRecord(state(channel), state(null), bot)!.title, 'Ses kanalından ayrıldı');
  const moved = voiceRecord(state(channel), state(destination), bot)!;
  assert.equal(moved.title, 'Ses kanalı değiştirdi');
  assert.match(recordText(moved), /\*\*Önce:\*\* <#555555555555555555>\n\*\*Sonra:\*\* <#333333333333333333>/);
  assert.equal(voiceRecord(state(channel), state(channel), bot), null);
  assert.equal(voiceRecord(state(null, true), state(channel, true), bot), null);
  assert.equal(voiceRecord(state(null, false, bot), state(channel, false, bot), bot), null);
});

test('AutoMod executions record blocked content once, skipping the alert action', () => {
  const execution = { action: { type: AutoModerationActionType.BlockMessage }, ruleId: '777777777777777777', userId: user, channelId: channel,
    content: 'yasak kelime', matchedKeyword: 'yasak', autoModerationRule: { name: 'Küfür' }, member: null };
  const blocked = autoModRecord(execution)!;
  assert.equal(blocked.title, 'AutoMod engelledi');
  assert.match(recordText(blocked), /\*\*Kural:\*\* Küfür\n\*\*Eşleşen:\*\* yasak/);
  assert.match(recordText(blocked), /\*\*İçerik\*\*\nyasak kelime/);
  assert.equal(autoModRecord({ ...execution, action: { type: AutoModerationActionType.SendAlertMessage } }), null);
  const timeout = autoModRecord({ ...execution, action: { type: AutoModerationActionType.Timeout, metadata: { durationSeconds: 60 } } })!;
  assert.equal(timeout.title, 'AutoMod susturdu');
  assert.match(recordText(timeout), /\*\*Süre:\*\* 1 dakika/);
});

test('invite tracker finds the single used invite or a consumed limited invite and reports unknown when ambiguous', async () => {
  const invite = (code: string, uses: number, maxUses = 0, inviterId = mod) => [code, { code, uses, maxUses, inviterId }] as const;
  let invites = new Collection([invite('aaa', 1), invite('bbb', 0, 0, user)]);
  let fail: unknown = null, vanity = 5;
  const guild = { vanityURLCode: null as string | null, fetchVanityData: async () => ({ uses: vanity }),
    invites: { fetch: async () => { if (fail) throw fail; return invites; } } };
  const tracker = new InviteTracker();
  await tracker.load(guild);
  invites = new Collection([invite('aaa', 2), invite('bbb', 0, 0, user)]);
  assert.deepEqual(await tracker.resolve(guild), { code: 'aaa', inviterId: mod });
  // A single-use invite disappears when it is consumed; a manually deleted unlimited one is not a candidate.
  tracker.created({ code: 'ccc', uses: 0, maxUses: 1, inviterId: user });
  tracker.deleted({ code: 'ccc' });
  assert.deepEqual(await tracker.resolve(guild), { code: 'ccc', inviterId: user });
  tracker.created({ code: 'ddd', uses: 0, maxUses: 0, inviterId: user });
  tracker.deleted({ code: 'ddd' });
  assert.equal(await tracker.resolve(guild), null);
  // Two increments in one refresh cannot be told apart.
  invites = new Collection([invite('aaa', 3), invite('bbb', 1, 0, user)]);
  assert.equal(await tracker.resolve(guild), null);
  // Vanity is credited only when its own counter grew.
  guild.vanityURLCode = 'ozel';
  await tracker.resolve(guild);
  assert.equal(await tracker.resolve(guild), null);
  vanity = 6;
  assert.equal(await tracker.resolve(guild), 'vanity');
  fail = Object.assign(new Error('forbidden'), { status: 403 });
  assert.equal(await tracker.resolve(guild), null);
  fail = null;
  assert.equal(await tracker.resolve(guild), null, 'requests pause after a permission failure');
});

test('invite tracker bounds waiting resolutions and stops on shutdown', async () => {
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  const guild = { invites: { fetch: async () => { ++calls; await gate; return new Collection<string, { code: string; uses: number; maxUses: number; inviterId: string }>(); } } };
  const tracker = new InviteTracker(2), abort = new AbortController();
  const waiting = [tracker.resolve(guild), tracker.resolve(guild), tracker.resolve(guild)];
  assert.equal(await waiting[2], null);
  abort.abort();
  assert.equal(await tracker.resolve(guild, abort.signal), null);
  release();
  await Promise.all(waiting);
  assert.equal(calls, 2);
});

function fixture(t: TestContext, removalGraceMs = 0) {
  const store = new SqliteStore(':memory:', '.'); store.open();
  const settings = new LoggingSettings(store), audit = new AuditLogService(settings), registry = new Registry();
  const module = createLoggingModule(audit, { removalGraceMs, bulkGraceMs: 0, deleteDelaysMs: [0] }); module.register(registry);
  const client = new Client({ intents: [] }), sent: Array<{ embeds: Array<{ toJSON(): { title?: string; description?: string } }> }> = [];
  const context: ExecutionContext = { client, guildId: 'guild', signal: new AbortController().signal, logger: createLogger([], { log() {} }) };
  t.mock.method(client.channels, 'fetch', async () => ({ id: destination, type: 0, guildId: 'guild',
    guild: { members: { fetchMe: async () => ({}) } }, permissionsFor: () => ({ has: () => true }),
    async send(data: typeof sent[number]) { sent.push(data); } }) as never);
  const tasks = new TaskGroup(context.logger), unbind = registry.bind(context, tasks);
  t.after(async () => { unbind(); await module.stop!(); await store.close(); });
  const emit = (event: string, ...args: unknown[]) => (client as unknown as { emit(name: string, ...data: unknown[]): boolean }).emit(event, ...args);
  const settle = async () => { await tasks.drain(); await audit.flush(); };
  const titles = () => sent.map(data => data.embeds[0]!.toJSON().title);
  return { settings, audit, registry, client, context, emit, settle, titles, sent };
}

const author = '666666666666666666', other = '777777777777777777';
const deletion = (id: string, count: number, at: number, overrides: Partial<AuditEntryLike> = {}) =>
  ({ ...entry({ action: AuditLogEvent.MessageDelete, targetId: author, extra: { channel: { id: channel }, count }, createdTimestamp: at, ...overrides }), id });

test('single deletions are attributed from new or merged audit entries; self-deletions stay unattributed', async () => {
  let entries = [deletion('1', 4, Date.now() - 600_000)];
  let calls = 0;
  const guild = { fetchAuditLogs: async () => { ++calls; return { entries: new Collection(entries.map(value => [value.id, value])) }; } };
  const deletes = new DeleteAttribution([0]);
  // An old entry is only the baseline: deleting one's own message changes no counter.
  assert.equal(await deletes.resolve(guild, channel, author), null);
  // Discord merged two more deletions into the same entry without a gateway event.
  entries = [deletion('1', 6, Date.now() - 600_000)];
  assert.equal(await deletes.resolve(guild, channel, author), mod);
  assert.equal(await deletes.resolve(guild, channel, author), mod);
  const before = calls;
  assert.equal(await deletes.resolve(guild, channel, author), null);
  assert.equal(calls, before + 1);
  entries = [deletion('2', 1, Date.now(), { executorId: other, targetId: user }), ...entries];
  assert.equal(await deletes.resolve(guild, channel, user), other);
  assert.equal(await deletes.resolve(guild, '888888888888888888', author), null);
  let denied = 0;
  const forbidden = new DeleteAttribution([0]), noAccess = { fetchAuditLogs: async () => { ++denied; throw { status: 403 }; } };
  assert.equal(await forbidden.resolve(noAccess, channel, author), null);
  assert.equal(await forbidden.resolve(noAccess, channel, author), null);
  assert.equal(denied, 1);
});

test('a moderator deletion is one card with the content and the executor', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination);
  const entries = [deletion('1', 1, Date.now())];
  f.client.guilds.cache.set('guild', { id: 'guild', fetchAuditLogs: async () => ({ entries: new Collection(entries.map(value => [value.id, value])) }) } as never);
  const message = (id: string) => ({ id, guildId: 'guild', channelId: channel, author: { id: author, bot: false, username: 'Deniz' },
    content: 'silinecek mesaj', attachments: new Collection(), partial: false });
  f.emit(Events.MessageDelete, message('900000000000000001')); await f.settle();
  f.emit(Events.MessageDelete, message('900000000000000002')); await f.settle();
  assert.deepEqual(f.titles(), ['Mesaj yetkili tarafından silindi', 'Mesaj silindi']);
  const description = f.sent[0]!.embeds[0]!.toJSON().description!;
  assert.ok(description.startsWith(`**Yetkili:** <@${mod}>\n**Kullanıcı:** <@${author}>`));
  assert.ok(description.includes('silinecek mesaj'));
  assert.equal(f.sent[1]!.embeds[0]!.toJSON().description!.includes('Yetkili'), false);
  // The gateway entry itself adds no second card.
  f.emit(Events.GuildAuditLogEntryCreate, deletion('3', 1, Date.now()), { id: 'guild' }); await f.settle();
  assert.equal(f.sent.length, 2);
});

test('bulk deletions show who deleted them, from the bulk entry or from the ban that removed the history', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination);
  const message = (id: string, from = author) => [id, { id, guildId: 'guild', channelId: channel, author: { id: from, bot: false }, content: 'x', attachments: new Collection(), partial: false }] as const;
  f.emit(Events.GuildAuditLogEntryCreate, entry({ action: AuditLogEvent.MessageBulkDelete, targetId: channel, extra: { count: 2 } }), { id: 'guild' });
  f.emit(Events.MessageBulkDelete, new Collection([message('1'), message('2', other)]), { id: channel, guildId: 'guild' });
  await f.settle();
  f.emit(Events.GuildAuditLogEntryCreate, entry({ action: AuditLogEvent.MemberBanAdd, targetId: author, executorId: other }), { id: 'guild' });
  await f.settle();
  f.emit(Events.MessageBulkDelete, new Collection([message('3'), message('4')]), { id: '888888888888888888', guildId: 'guild' });
  await f.settle();
  f.emit(Events.MessageBulkDelete, new Collection([message('5', user)]), { id: '888888888888888888', guildId: 'guild' });
  await f.settle();
  const descriptions = f.sent.map(data => data.embeds[0]!.toJSON().description!);
  assert.deepEqual(f.titles(), ['Mesajlar yetkili tarafından silindi', 'Üye yasaklandı', 'Mesajlar yetkili tarafından silindi', 'Mesajlar silindi']);
  assert.equal(descriptions[0], `**Yetkili:** <@${mod}>\n**Kanal:** <#${channel}>\n**Mesaj sayısı:** 2`);
  assert.equal(descriptions[2], `**Yetkili:** <@${other}>\n**Kullanıcı:** <@${author}>\n**Kanal:** <#888888888888888888>\n**Mesaj sayısı:** 2`);
  assert.equal(descriptions[3], `**Kullanıcı:** <@${user}>\n**Kanal:** <#888888888888888888>\n**Mesaj sayısı:** 1`);
});

test('logging subscribes to moderation, invite, voice and AutoMod events', (t) => {
  const module = createLoggingModule(new AuditLogService(new LoggingSettings(new SqliteStore(':memory:', '.'))));
  for (const intent of [GatewayIntentBits.GuildModeration, GatewayIntentBits.GuildInvites, GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.AutoModerationExecution]) {
    assert.ok(module.intents!.includes(intent));
  }
  t.after(() => module.stop?.());
});

test('a kick replaces the plain leave record, even when the audit entry arrives after the removal', async (t) => {
  const f = fixture(t, 200); f.settings.setChannel(destination);
  const member = (id: string) => ({ id, guild: { id: 'guild' }, joinedTimestamp: null, user: { id, username: 'Deniz', bot: false } });
  f.emit(Events.GuildMemberRemove, member(user));
  await new Promise(resolve => setTimeout(resolve, 20));
  f.emit(Events.GuildAuditLogEntryCreate, entry({}), { id: 'guild' });
  f.emit(Events.GuildMemberRemove, member('888888888888888888'));
  await f.settle();
  assert.deepEqual(f.titles(), ['Üye atıldı', 'Üye ayrıldı']);
  f.emit(Events.GuildAuditLogEntryCreate, entry({}), { id: 'other' });
  await f.settle();
  assert.equal(f.sent.length, 2);
});

test('disabled groups drop their records and the category subcommand reports and persists the state', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination);
  const replies: string[] = [];
  const run = (action: string, options: Record<string, string> = {}) => f.registry.commands.get('logs')!.execute({
    user: { id: user }, guildId: 'guild', options: { getSubcommand: () => action, getString: (key: string) => options[key] ?? null },
    async editReply(data: string | { content: string }) { replies.push(typeof data === 'string' ? data : data.content); },
  } as unknown as ChatInputCommandInteraction, f.context);
  await run('category', { group: 'voice', state: 'off' });
  assert.equal(replies.at(-1), 'Ses: Kapalı.');
  const state = (channelId: string | null) => ({ id: user, channelId, guild: { id: 'guild' }, member: { user: { id: user, bot: false } } });
  f.emit(Events.VoiceStateUpdate, state(null), state(channel));
  f.emit(Events.GuildAuditLogEntryCreate, entry({ action: AuditLogEvent.MemberUpdate, changes: [{ key: 'nick', old: 'a', new: 'b' }] }), { id: 'guild' });
  await f.settle();
  assert.deepEqual(f.titles(), ['Takma ad değişti']);
  await run('status');
  assert.match(replies.at(-1)!, /Kapalı gruplar: Ses/);
  await run('category', { group: 'voice', state: 'on' });
  await run('status');
  assert.match(replies.at(-1)!, /Kapalı gruplar: Yok/);
  f.emit(Events.VoiceStateUpdate, state(null), state(channel));
  await f.settle();
  assert.deepEqual(f.titles(), ['Takma ad değişti', 'Ses kanalına katıldı']);
});

test('joins show the inviting code and creator when invite counters identify it', async (t) => {
  const f = fixture(t); f.settings.setChannel(destination);
  let uses = 0;
  const guild = { id: 'guild', vanityURLCode: null, invites: { fetch: async () => new Collection([['davet', { code: 'davet', uses, maxUses: 0, inviterId: mod }]]) } };
  const member = { id: user, guild, joinedTimestamp: null, user: { id: user, username: 'Deniz', bot: false, createdTimestamp: 1_700_000_000_000 } };
  f.emit(Events.GuildMemberAdd, member);
  await f.settle();
  uses = 1;
  f.emit(Events.GuildMemberAdd, member);
  await f.settle();
  assert.match(f.sent[0]!.embeds[0]!.toJSON().description!, /\*\*Davet:\*\* Bilinmiyor/);
  assert.match(f.sent[1]!.embeds[0]!.toJSON().description!, /\*\*Davet:\*\* `davet` · <@222222222222222222>/);
});

test('AutoMod rule edits of structured settings are logged with the rule name', () => {
  const updated = auditEntryRecord(entry({ action: AuditLogEvent.AutoModerationRuleUpdate, targetId: '777777777777777777',
    target: { id: '777777777777777777', name: 'Küfür' }, changes: [{ key: '$add_keyword_filter', new: ['yeni'] }] }), bot, 'guild')!;
  assert.equal(text(updated), `**Yetkili:** <@${mod}>\n**Ad:** Küfür\n**Kural ayarları:** Değişti`);
  const execution = { action: { type: AutoModerationActionType.BlockMessage }, ruleId: '777777777777777777', userId: user, channelId: null,
    content: 'x', matchedKeyword: null, autoModerationRule: null, member: null };
  assert.match(recordText(autoModRecord(execution, 'Fetched')!), /\*\*Kural:\*\* Fetched/);
});

test('log text neutralizes masked links, headings, lists and quotes from user content', () => {
  const escaped = content('[discord.gift/x](https://evil.example)\n# Başlık\n- madde\n1. sıra\n> alıntı');
  assert.deepEqual(escaped.split('\n'), ['\\[discord.gift/x](https://evil.example)', '\\# Başlık', '\\- madde', '1\\. sıra', '\\> alıntı']);
});

test('identity ids encode label indexes in base36 and still decode older decimal ids', () => {
  const values = [{ label: 'rule' as const, id: '777777777777777777' }, { label: 'user' as const, id: user }];
  assert.deepEqual(decodeIdentityId(identityId(values)!), values);
  const old = `audit:ids:v2:1${BigInt(channel).toString(36)}`;
  assert.deepEqual(decodeIdentityId(old), [{ label: 'channel', id: channel }]);
  assert.equal(decodeIdentityId(`audit:ids:v2:z${BigInt(channel).toString(36)}`), undefined);
});
