import { AuditLogEvent, AutoModerationActionType, PermissionsBitField, type Collection, type Invite } from 'discord.js';
import { setTimeout as wait } from 'node:timers/promises';
import { messages } from '../../messages.js';
import { content, messageLink } from './service.js';
import { record, type AuditRecord, type LogSection } from './record.js';
import type { LogCategory } from './settings.js';

const RED = 0xdd6565, YELLOW = 0xe0b45e, GREEN = 0x6db58c;
const t = messages.audit.titles, f = messages.audit.fields, a = messages.audit;

type Actor = Parameters<typeof record>[2];
export interface AuditChange { readonly key: string; readonly old?: unknown; readonly new?: unknown }
/** The subset of a Discord audit log entry that the formatter reads. */
export interface AuditEntryLike {
  readonly action: number;
  readonly executorId: string | null;
  readonly executor?: Actor;
  readonly targetId: string | null;
  readonly reason: string | null;
  readonly changes: readonly AuditChange[];
  readonly extra?: unknown;
  /** discord.js rebuilds a `name` from changes for targets it cannot resolve (webhooks, rules, expressions). */
  readonly target?: unknown;
  readonly createdTimestamp?: number;
}

type Target = 'user' | 'channel' | 'role';
interface Spec {
  readonly title: string; readonly color: number; readonly category: LogCategory; readonly target?: Target; readonly update?: boolean;
  /** Shows the target's name even when the name itself did not change. */
  readonly named?: boolean;
}
const E = AuditLogEvent;
const specs: Partial<Record<number, Spec>> = {
  [E.GuildUpdate]: { title: t.serverUpdated, color: YELLOW, category: 'server', update: true },
  [E.ChannelCreate]: { title: t.channelCreated, color: GREEN, category: 'channels', target: 'channel' },
  [E.ChannelUpdate]: { title: t.channelUpdated, color: YELLOW, category: 'channels', target: 'channel', update: true },
  [E.ChannelDelete]: { title: t.channelDeleted, color: RED, category: 'channels' },
  [E.ChannelOverwriteCreate]: { title: t.permissionsChanged, color: YELLOW, category: 'channels', target: 'channel' },
  [E.ChannelOverwriteUpdate]: { title: t.permissionsChanged, color: YELLOW, category: 'channels', target: 'channel' },
  [E.ChannelOverwriteDelete]: { title: t.permissionsChanged, color: YELLOW, category: 'channels', target: 'channel' },
  [E.MemberKick]: { title: t.kicked, color: RED, category: 'moderation', target: 'user' },
  [E.MemberPrune]: { title: t.pruned, color: RED, category: 'moderation' },
  [E.MemberBanAdd]: { title: t.banned, color: RED, category: 'moderation', target: 'user' },
  [E.MemberBanRemove]: { title: t.unbanned, color: GREEN, category: 'moderation', target: 'user' },
  [E.MemberRoleUpdate]: { title: t.roles, color: YELLOW, category: 'members', target: 'user' },
  [E.MemberMove]: { title: t.membersMoved, color: YELLOW, category: 'voice' },
  [E.MemberDisconnect]: { title: t.membersDisconnected, color: YELLOW, category: 'voice' },
  [E.BotAdd]: { title: t.botAdded, color: YELLOW, category: 'server', target: 'user' },
  [E.RoleCreate]: { title: t.roleCreated, color: GREEN, category: 'roles', target: 'role' },
  [E.RoleUpdate]: { title: t.roleUpdated, color: YELLOW, category: 'roles', target: 'role', update: true },
  [E.RoleDelete]: { title: t.roleDeleted, color: RED, category: 'roles' },
  [E.InviteCreate]: { title: t.inviteCreated, color: GREEN, category: 'invites' },
  [E.InviteDelete]: { title: t.inviteDeleted, color: RED, category: 'invites' },
  [E.WebhookCreate]: { title: t.webhookCreated, color: YELLOW, category: 'server', named: true },
  [E.WebhookUpdate]: { title: t.webhookUpdated, color: YELLOW, category: 'server', update: true, named: true },
  [E.WebhookDelete]: { title: t.webhookDeleted, color: RED, category: 'server', named: true },
  [E.EmojiCreate]: { title: t.emojiCreated, color: GREEN, category: 'expressions', named: true },
  [E.EmojiUpdate]: { title: t.emojiUpdated, color: YELLOW, category: 'expressions', update: true, named: true },
  [E.EmojiDelete]: { title: t.emojiDeleted, color: RED, category: 'expressions', named: true },
  [E.StickerCreate]: { title: t.stickerCreated, color: GREEN, category: 'expressions', named: true },
  [E.StickerUpdate]: { title: t.stickerUpdated, color: YELLOW, category: 'expressions', update: true, named: true },
  [E.StickerDelete]: { title: t.stickerDeleted, color: RED, category: 'expressions', named: true },
  // Message deletions are merged into the deletion record itself (content + executor), see DeleteAttribution.
  [E.MessagePin]: { title: t.pinned, color: YELLOW, category: 'messages', target: 'user' },
  [E.MessageUnpin]: { title: t.unpinned, color: YELLOW, category: 'messages', target: 'user' },
  [E.ThreadCreate]: { title: t.threadCreated, color: GREEN, category: 'channels', target: 'channel' },
  [E.ThreadUpdate]: { title: t.threadUpdated, color: YELLOW, category: 'channels', target: 'channel', update: true },
  [E.ThreadDelete]: { title: t.threadDeleted, color: RED, category: 'channels' },
  [E.AutoModerationRuleCreate]: { title: t.automodRuleCreated, color: GREEN, category: 'automod', named: true },
  [E.AutoModerationRuleUpdate]: { title: t.automodRuleUpdated, color: YELLOW, category: 'automod', update: true, named: true },
  [E.AutoModerationRuleDelete]: { title: t.automodRuleDeleted, color: RED, category: 'automod', named: true },
};

/** Entries whose target leaves the server; the plain leave record is skipped for them. */
export const REMOVAL_ACTIONS: ReadonlySet<number> = new Set([E.MemberKick, E.MemberBanAdd]);

const channelKeys = new Set(['parent_id', 'channel_id', 'system_channel_id', 'rules_channel_id', 'public_updates_channel_id', 'afk_channel_id']);
const secondKeys = new Set(['rate_limit_per_user', 'afk_timeout', 'max_age']);
const labels = a.changeLabels as Record<string, string>;
// Structured AutoMod settings are summarized as one "changed" line instead of being dumped.
const ruleKeys = new Set(['trigger_metadata', 'actions', 'exempt_roles', 'exempt_channels', 'event_type', 'trigger_type']);
const isRuleKey = (key: string) => ruleKeys.has(key) || /^\$(?:add|remove)_/u.test(key);

function snowflake(value: unknown): value is string { return typeof value === 'string' && /^\d{17,20}$/u.test(value); }

function display(key: string, value: unknown, channelLike: boolean): string | null {
  if (value === null || value === undefined || value === '') return messages.common.none;
  if (typeof value === 'boolean') return value ? messages.common.yes : messages.common.no;
  if (channelKeys.has(key)) return snowflake(value) ? a.channel(value) : messages.common.none;
  if (key === 'owner_id') return snowflake(value) ? a.user(value) : messages.common.none;
  if (key === 'color' && typeof value === 'number') return a.colorValue(value);
  if (secondKeys.has(key) && typeof value === 'number') return value ? a.duration(value * 1000) : key === 'max_age' ? a.unlimited : messages.common.disabled;
  if (key === 'auto_archive_duration' && typeof value === 'number') return a.duration(value * 60_000);
  if (key === 'max_uses' && typeof value === 'number') return value ? a.number(value) : a.unlimited;
  if (key === 'communication_disabled_until' && typeof value === 'string') {
    const at = Date.parse(value); return Number.isFinite(at) ? a.time(at) : messages.common.none;
  }
  if (key === 'type' && typeof value === 'number') return channelLike ? a.channelTypes[value] ?? a.number(value) : null;
  if (key === 'code' && typeof value === 'string') return a.code(value);
  if (typeof value === 'number') return a.number(value);
  if (typeof value === 'string') return content(value);
  return null;
}

/** Labeled, human-readable change lines; unknown or structural keys (positions, ids) are omitted. */
function changeItems(changes: readonly AuditChange[], channelLike: boolean): LogSection[] {
  const items: LogSection[] = [];
  if (changes.some(change => isRuleKey(change.key))) items.push({ name: f.ruleSettings, value: a.changed });
  for (const change of changes) {
    const label = labels[change.key];
    if (!label) continue;
    if (change.key.endsWith('_hash')) { items.push({ name: label, value: a.changed }); continue; }
    const hasOld = 'old' in change && change.old !== undefined, hasNew = 'new' in change && change.new !== undefined;
    const before = hasOld ? display(change.key, change.old, channelLike) : null, after = hasNew ? display(change.key, change.new, channelLike) : null;
    if (hasOld && hasNew) { if (before !== null && after !== null && before !== after) items.push({ name: label, value: a.change(before, after) }); }
    else if (after !== null) items.push({ name: label, value: after });
    else if (before !== null) items.push({ name: label, value: before });
  }
  return items;
}

function bits(value: unknown): bigint {
  try { return typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint' ? BigInt(value) : 0n; }
  catch { return 0n; }
}
function permissionNames(value: bigint): string {
  return new PermissionsBitField(value).toArray().map(name => a.permissions[name] ?? name).join(', ');
}

function rolePermissionItems(changes: readonly AuditChange[]): LogSection[] {
  const change = changes.find(item => item.key === 'permissions');
  if (!change) return [];
  const before = bits(change.old), after = bits(change.new), granted = after & ~before, revoked = before & ~after;
  return [...(granted ? [{ name: f.grantedPermissions, value: permissionNames(granted) }] : []),
    ...(revoked ? [{ name: f.revokedPermissions, value: permissionNames(revoked) }] : [])];
}

function overwriteItems(changes: readonly AuditChange[]): LogSection[] {
  const pick = (key: string, side: 'old' | 'new') => bits(changes.find(item => item.key === key)?.[side]);
  const allowBefore = pick('allow', 'old'), allowAfter = pick('allow', 'new'), denyBefore = pick('deny', 'old'), denyAfter = pick('deny', 'new');
  const allowed = allowAfter & ~allowBefore, denied = denyAfter & ~denyBefore;
  const neutral = (allowBefore | denyBefore) & ~(allowAfter | denyAfter);
  return [...(allowed ? [{ name: f.allowed, value: permissionNames(allowed) }] : []),
    ...(denied ? [{ name: f.denied, value: permissionNames(denied) }] : []),
    ...(neutral ? [{ name: f.neutral, value: permissionNames(neutral) }] : [])];
}

function extraField(extra: unknown, key: string): unknown {
  return extra && typeof extra === 'object' && key in extra ? (extra as Record<string, unknown>)[key] : undefined;
}
function extraChannel(extra: unknown): string | undefined {
  const channel = extraField(extra, 'channel');
  const id = channel && typeof channel === 'object' && 'id' in channel ? channel.id : undefined;
  return snowflake(id) ? id : undefined;
}

function memberUpdateSpec(changes: readonly AuditChange[]): Spec | null {
  const timeout = changes.find(change => change.key === 'communication_disabled_until');
  if (timeout) return timeout.new ? { title: t.timedOut, color: RED, category: 'moderation', target: 'user' }
    : { title: t.timeoutRemoved, color: GREEN, category: 'moderation', target: 'user' };
  if (changes.some(change => change.key === 'nick')) return { title: t.nickname, color: YELLOW, category: 'members', target: 'user' };
  if (changes.some(change => change.key === 'mute' || change.key === 'deaf')) return { title: t.memberVoice, color: YELLOW, category: 'voice', target: 'user' };
  return null;
}

/** Converts an audit log entry to a record. Entries made by this bot are left to the command record. */
export function auditEntryRecord(entry: AuditEntryLike, botId: string | undefined, guildId: string): AuditRecord | null {
  if (botId && entry.executorId === botId) return null;
  const spec = entry.action === E.MemberUpdate ? memberUpdateSpec(entry.changes) : specs[entry.action];
  if (!spec) return null;
  const value = record(spec.title, spec.color, entry.executor ?? null, entry.createdTimestamp ?? Date.now());
  value.category = spec.category;
  if (snowflake(entry.executorId)) {
    value.items.push({ name: f.executor, value: a.user(entry.executorId) });
    value.identities.push({ label: 'executor', id: entry.executorId });
  }
  if (spec.target && snowflake(entry.targetId)) {
    const id = entry.targetId;
    value.items.push({ name: f.target, value: spec.target === 'user' ? a.user(id) : spec.target === 'channel' ? a.channel(id) : a.role(id) });
    value.identities.push({ label: spec.target === 'user' ? 'targetUser' : spec.target === 'channel' ? 'targetChannel' : 'targetRole', id });
  }
  const details: LogSection[] = [];
  const channel = extraChannel(entry.extra), count = extraField(entry.extra, 'count');
  if (channel) { details.push({ name: f.channel, value: a.channel(channel) }); value.identities.push({ label: 'channel', id: channel }); }
  if (typeof count === 'number' || typeof count === 'string') {
    const members = entry.action === E.MemberMove || entry.action === E.MemberDisconnect;
    details.push({ name: members ? f.memberCount : f.count, value: a.number(Number(count)) });
  }
  if (entry.action === E.MemberPrune) {
    const removed = extraField(entry.extra, 'removed'), days = extraField(entry.extra, 'days');
    if (removed !== undefined) details.push({ name: f.removedMembers, value: a.number(Number(removed)) });
    if (days !== undefined) details.push({ name: f.days, value: a.number(Number(days)) });
  }
  if (entry.action === E.MessagePin || entry.action === E.MessageUnpin) {
    const messageId = extraField(entry.extra, 'messageId');
    if (channel && snowflake(messageId)) value.messageLink = messageLink(guildId, channel, messageId);
  }
  if (entry.action === E.ChannelOverwriteCreate || entry.action === E.ChannelOverwriteUpdate || entry.action === E.ChannelOverwriteDelete) {
    const id = extraField(entry.extra, 'id'), type = extraField(entry.extra, 'type');
    if (snowflake(id)) {
      const role = type === 0 || type === '0' || (type === undefined && extraField(entry.extra, 'hexColor') !== undefined);
      details.push({ name: role ? f.role : f.user, value: role ? a.role(id) : a.user(id) });
      value.identities.push({ label: role ? 'targetRole' : 'targetUser', id });
    }
    details.push(...overwriteItems(entry.changes));
  } else if (entry.action === E.MemberRoleUpdate) {
    for (const [key, name] of [['$add', f.added], ['$remove', f.removed]] as const) {
      const roles = entry.changes.find(change => change.key === key)?.new;
      const ids = Array.isArray(roles) ? roles.map(role => role && typeof role === 'object' && 'id' in role ? role.id : undefined).filter(snowflake) : [];
      if (ids.length) details.push({ name, value: a.roleList(ids) });
    }
  } else {
    const channelLike = spec.category === 'channels';
    details.push(...changeItems(entry.changes, channelLike));
    if (spec.category === 'roles' && entry.action !== E.RoleDelete) details.push(...rolePermissionItems(entry.changes));
  }
  if (spec.update && !details.length) return null;
  const targetName = extraField(entry.target, 'name');
  if (spec.named && typeof targetName === 'string' && targetName && !entry.changes.some(change => change.key === 'name')) {
    details.unshift({ name: f.name, value: content(targetName) });
  }
  if (entry.action === E.MemberUpdate && !details.length) return null;
  value.items.push(...details);
  if (entry.reason) value.items.push({ name: f.reason, value: content(entry.reason) });
  return value;
}

export interface VoiceStateLike {
  readonly id: string;
  readonly channelId: string | null;
  readonly member?: { readonly user: Actor & { readonly bot?: boolean } } | null;
}

export function voiceRecord(before: VoiceStateLike, after: VoiceStateLike, botId: string | undefined): AuditRecord | null {
  if (before.channelId === after.channelId || after.id === botId) return null;
  const user = after.member?.user ?? before.member?.user;
  if (user?.bot) return null;
  const title = !before.channelId ? t.voiceJoined : !after.channelId ? t.voiceLeft : t.voiceMoved;
  const value = record(title, !before.channelId ? GREEN : !after.channelId ? RED : YELLOW, user ?? null);
  value.category = 'voice';
  value.items.push({ name: f.user, value: a.user(after.id) });
  value.identities.push({ label: 'user', id: after.id });
  if (before.channelId && after.channelId) {
    value.items.push({ name: f.before, value: a.channel(before.channelId) }, { name: f.after, value: a.channel(after.channelId) });
  } else value.items.push({ name: f.channel, value: a.channel((after.channelId ?? before.channelId)!) });
  for (const id of [before.channelId, after.channelId]) if (id) value.identities.push({ label: 'channel', id });
  return value;
}

export interface AutoModExecutionLike {
  readonly action: { readonly type: number; readonly metadata?: { readonly durationSeconds?: number | null } };
  readonly ruleId: string;
  readonly userId: string;
  readonly channelId: string | null;
  readonly content: string;
  readonly matchedKeyword: string | null;
  readonly autoModerationRule?: { readonly name: string } | null;
  readonly member?: { readonly user: Actor } | null;
}

export function autoModRecord(execution: AutoModExecutionLike, ruleName?: string): AuditRecord | null {
  if (execution.action.type === AutoModerationActionType.SendAlertMessage) return null;
  const timeout = execution.action.type === AutoModerationActionType.Timeout;
  const value = record(timeout ? t.automodTimedOut : t.automodBlocked, RED, execution.member?.user ?? null);
  value.category = 'automod';
  value.items.push({ name: f.user, value: a.user(execution.userId) });
  value.identities.push({ label: 'user', id: execution.userId });
  if (execution.channelId) {
    value.items.push({ name: f.channel, value: a.channel(execution.channelId) });
    value.identities.push({ label: 'channel', id: execution.channelId });
  }
  const name = ruleName ?? execution.autoModerationRule?.name;
  value.items.push({ name: f.rule, value: name ? content(name) : a.code(execution.ruleId) });
  value.identities.push({ label: 'rule', id: execution.ruleId });
  if (execution.matchedKeyword) value.items.push({ name: f.keyword, value: content(execution.matchedKeyword) });
  const seconds = execution.action.metadata?.durationSeconds;
  if (timeout && seconds) value.items.push({ name: f.duration, value: a.duration(seconds * 1000) });
  if (execution.content) value.sections.push({ name: f.content, value: content(execution.content) });
  return value;
}

type InviteLike = Pick<Invite, 'code' | 'uses' | 'inviterId' | 'maxUses'>;
export interface InviteGuild {
  readonly invites: { fetch(): Promise<Collection<string, InviteLike>> };
  readonly vanityURLCode?: string | null;
  fetchVanityData?(): Promise<{ readonly uses: number }>;
}
export type InviteSource = { readonly code: string; readonly inviterId: string | null } | 'vanity' | null;
interface Known { readonly uses: number; readonly maxUses: number; readonly inviterId: string | null }
type InviteEvent = { readonly created: InviteLike } | { readonly deleted: string };

const known = (invite: InviteLike): Known => ({ uses: invite.uses ?? 0, maxUses: invite.maxUses ?? 0, inviterId: invite.inviterId ?? null });
/** Only a limited invite that was one use short of its limit can disappear because a join consumed it. */
const lastUse = (value: Known) => value.maxUses > 0 && value.uses + 1 >= value.maxUses;
const forbidden = (error: unknown) => !!error && typeof error === 'object'
  && (('status' in error && error.status === 403) || ('code' in error && error.code === 50013));

/**
 * Infers the invite of a join by comparing use counters. Unknown whenever ambiguous: bursts of joins,
 * missing permission, or more joins waiting than the bounded queue accepts.
 */
export class InviteTracker {
  private uses = new Map<string, Known>();
  private readonly consumed = new Map<string, { readonly inviterId: string | null; readonly at: number }>();
  private vanityUses: number | null = null;
  private loaded = false;
  private waiting = 0;
  private pausedUntil = 0;
  private inflight: InviteEvent[] | null = null;
  private queue: Promise<void> = Promise.resolve();
  constructor(private readonly maxWaiting = 5, private readonly pauseMs = 600_000) {}

  /** Counters are stale once a join is skipped; the next resolution only reloads them. */
  invalidate(): void { this.loaded = false; }

  load(guild: InviteGuild): Promise<void> {
    const task = this.queue.then(() => this.refresh(guild)).then(() => {}, () => {});
    this.queue = task;
    return task;
  }

  created(invite: InviteLike): void {
    this.inflight?.push({ created: invite });
    this.uses.set(invite.code, known(invite));
  }

  deleted(invite: Pick<Invite, 'code'>): void {
    this.inflight?.push({ deleted: invite.code });
    const value = this.uses.get(invite.code);
    this.uses.delete(invite.code);
    if (value && lastUse(value)) this.consumed.set(invite.code, { inviterId: value.inviterId, at: Date.now() });
    while (this.consumed.size > 64) this.consumed.delete(this.consumed.keys().next().value!);
  }

  resolve(guild: InviteGuild, signal?: AbortSignal): Promise<InviteSource> {
    if (signal?.aborted || Date.now() < this.pausedUntil || this.waiting >= this.maxWaiting) {
      this.loaded = false;
      return Promise.resolve(null);
    }
    ++this.waiting;
    const task = this.queue.then(async (): Promise<InviteSource> => {
      try {
        if (signal?.aborted) { this.loaded = false; return null; }
        const wasLoaded = this.loaded, before = new Map(this.uses), vanityBefore = this.vanityUses;
        let fresh;
        try { fresh = await this.refresh(guild); } catch { return null; }
        if (!wasLoaded) return null;
        const used = [...fresh.values()].filter(invite => (invite.uses ?? 0) > (before.get(invite.code)?.uses ?? 0));
        if (used.length) return used.length === 1 ? { code: used[0]!.code, inviterId: used[0]!.inviterId ?? null } : null;
        const now = Date.now();
        for (const [code, value] of this.consumed) if (now - value.at > 15_000) this.consumed.delete(code);
        const candidates = new Map<string, string | null>();
        for (const [code, value] of before) if (!fresh.has(code) && lastUse(value)) candidates.set(code, value.inviterId);
        for (const [code, value] of this.consumed) if (!fresh.has(code)) candidates.set(code, value.inviterId);
        const vanity = vanityBefore !== null && this.vanityUses !== null && this.vanityUses > vanityBefore;
        if (candidates.size === 1 && !vanity) {
          const [code, inviterId] = [...candidates][0]!;
          this.consumed.delete(code);
          return { code, inviterId };
        }
        return !candidates.size && vanity ? 'vanity' : null;
      } finally { --this.waiting; }
    });
    this.queue = task.then(() => {}, () => {});
    return task.catch(() => null);
  }

  private async refresh(guild: InviteGuild) {
    this.inflight = [];
    try {
      let fresh;
      try { fresh = await guild.invites.fetch(); }
      catch (error) {
        this.loaded = false;
        // Without Manage Server every request fails; stop asking for a while instead of failing on every join.
        if (forbidden(error)) this.pausedUntil = Date.now() + this.pauseMs;
        throw error;
      }
      const uses = new Map([...fresh.values()].map(invite => [invite.code, known(invite)]));
      this.vanityUses = null;
      if (guild.vanityURLCode && guild.fetchVanityData) {
        try { this.vanityUses = (await guild.fetchVanityData()).uses; } catch { this.vanityUses = null; }
      }
      // Invite events that arrived while the request was in flight are newer than the fetched list.
      for (const event of this.inflight) {
        if ('created' in event) uses.set(event.created.code, known(event.created)); else uses.delete(event.deleted);
      }
      this.uses = uses;
      this.loaded = true;
      return fresh;
    } finally { this.inflight = null; }
  }
}

export interface AuditLogGuild {
  fetchAuditLogs(options: { type: number; limit: number }): Promise<{ entries: Collection<string, AuditEntryLike & { readonly id: string }> }>;
}

/**
 * Finds who deleted a single message. Discord merges repeated deletions by the same deleter of the same author's
 * messages in one channel into one entry and only raises its count, without a gateway event, so the counters are
 * compared after each deletion. Deleting one's own message creates no entry: it stays unattributed, never guessed.
 */
export class DeleteAttribution {
  private counts = new Map<string, number>();
  private readonly credits = new Map<string, { readonly executorId: string; remaining: number; readonly at: number }>();
  private waiting = 0;
  private pausedUntil = 0;
  private queue: Promise<void> = Promise.resolve();
  constructor(private readonly delays: readonly number[] = [1000, 2000], private readonly maxWaiting = 10, private readonly pauseMs = 600_000) {}

  async resolve(guild: AuditLogGuild, channelId: string, authorId: string, signal?: AbortSignal): Promise<string | null> {
    const key = `${channelId}:${authorId}`;
    const ready = this.take(key);
    if (ready || signal?.aborted || Date.now() < this.pausedUntil || this.waiting >= this.maxWaiting) return ready;
    ++this.waiting;
    try {
      // The entry can appear shortly after the gateway event; a second look covers slow propagation.
      for (const delay of this.delays) {
        await wait(delay, undefined, { signal });
        await this.scan(guild);
        const found = this.take(key);
        if (found || Date.now() < this.pausedUntil) return found;
      }
      return null;
    } catch { return null; } finally { --this.waiting; }
  }

  private take(key: string): string | null {
    const now = Date.now();
    for (const [other, credit] of this.credits) if (now - credit.at > 30_000) this.credits.delete(other);
    const credit = this.credits.get(key);
    if (!credit) return null;
    if (--credit.remaining <= 0) this.credits.delete(key);
    return credit.executorId;
  }

  /** Serialized, so two deletions never claim the same counter increment. */
  private scan(guild: AuditLogGuild): Promise<void> {
    this.queue = this.queue.then(async () => {
      let logs;
      try { logs = await guild.fetchAuditLogs({ type: E.MessageDelete, limit: 25 }); }
      catch (error) { if (forbidden(error)) this.pausedUntil = Date.now() + this.pauseMs; return; }
      const now = Date.now(), counts = new Map<string, number>();
      for (const entry of logs.entries.values()) {
        const count = Number(extraField(entry.extra, 'count') ?? 1) || 1;
        counts.set(entry.id, count);
        const before = this.counts.get(entry.id);
        // An entry not seen before counts only when it is new; an old one is just the baseline.
        const added = before === undefined ? (now - (entry.createdTimestamp ?? 0) <= 60_000 ? count : 0) : count - before;
        const channel = extraChannel(entry.extra);
        if (added <= 0 || !channel || !snowflake(entry.targetId) || !snowflake(entry.executorId)) continue;
        const key = `${channel}:${entry.targetId}`, credit = this.credits.get(key);
        this.credits.set(key, { executorId: entry.executorId, remaining: (credit?.executorId === entry.executorId ? credit.remaining : 0) + added, at: now });
      }
      this.counts = counts;
    }).catch(() => {});
    return this.queue;
  }
}
