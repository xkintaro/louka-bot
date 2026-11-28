import {
  AuditLogEvent, ChannelType, Events, GatewayIntentBits, Partials, PermissionFlagsBits, SlashCommandBuilder,
  type Guild, type Message, type PartialMessage,
} from 'discord.js';
import { setTimeout as wait } from 'node:timers/promises';
import { UserError, type BotModule } from '../../core/contracts.js';
import { messages } from '../../messages.js';
import { ResetConfirmations } from '../reset-confirmations.js';
import { AuditLogService, content, logPermissions, messageLink } from './service.js';
import { registerLogControls } from './pages.js';
import { attachmentSection } from './format.js';
import { record, type AuditRecord } from './record.js';
import { replyCommitted, textChannel } from '../command-helpers.js';
import { LOG_CATEGORIES, isLogCategory } from './settings.js';
import { DeleteAttribution, InviteTracker, REMOVAL_ACTIONS, auditEntryRecord, autoModRecord, voiceRecord, type AuditEntryLike, type AuditLogGuild, type InviteGuild } from './events.js';

type LogMessage = Message | PartialMessage;

export interface LoggingOptions {
  /** How long a leave waits for a kick/ban audit entry of the same member. */
  readonly removalGraceMs?: number;
  /** How long a bulk deletion waits for its audit entry. */
  readonly bulkGraceMs?: number;
  /** Waits before each audit log lookup of a single deletion. */
  readonly deleteDelaysMs?: readonly number[];
}

interface RecentAction { readonly executorId: string; readonly at: number }
/** Last action per key within the window; older entries are dropped and the map stays small. */
function recent(map: Map<string, RecentAction>, key: string, windowMs: number): RecentAction | undefined {
  const now = Date.now();
  for (const [other, value] of map) if (now - value.at > windowMs) map.delete(other);
  return map.get(key);
}
function remember(map: Map<string, RecentAction>, key: string, executorId: string): void {
  map.delete(key); map.set(key, { executorId, at: Date.now() });
  while (map.size > 256) map.delete(map.keys().next().value!);
}

export function createLoggingModule(audit: AuditLogService, options: LoggingOptions = {}): BotModule {
  const settings = audit.settings, resets = new ResetConfirmations('logs');
  const removalGraceMs = options.removalGraceMs ?? 3000, bulkGraceMs = options.bulkGraceMs ?? 2000;
  const deletes = new DeleteAttribution(options.deleteDelaysMs);
  // Bulk deletions are attributed from their gateway entry, or to the ban that removed the author's history.
  const bulkDeletes = new Map<string, RecentAction>(), bans = new Map<string, RecentAction>();
  const removals = new Map<string, number>(), invites = new InviteTracker();
  const removedRecently = (id: string) => {
    const now = Date.now();
    for (const [key, at] of removals) if (now - at > 30_000) removals.delete(key);
    return removals.has(id);
  };
  let operation = 0, prunedAt = 0;
  // Rule names are not in the cache without fetching; a small map avoids a request per execution.
  const ruleNames = new Map<string, string>();
  const ruleName = async (guild: Guild, ruleId: string): Promise<string | undefined> => {
    if (ruleNames.has(ruleId)) return ruleNames.get(ruleId);
    try {
      const rule = await guild.autoModerationRules.fetch(ruleId);
      if (ruleNames.size >= 64) ruleNames.delete(ruleNames.keys().next().value!);
      ruleNames.set(ruleId, rule.name);
      return rule.name;
    } catch { return undefined; }
  };
  const attachmentUpdates = new Map<string, number>();
  const ignore = (message: LogMessage) => !settings.channel()
    || message.author?.bot === true || !!message.webhookId || message.system === true;
  const identity = (value: AuditRecord, message: LogMessage) => {
    value.items.push({ name: messages.audit.fields.user, value: message.author ? messages.audit.user(message.author.id) : messages.audit.unknown },
      { name: messages.audit.fields.channel, value: messages.audit.channel(message.channelId) });
    if (message.author) value.identities.push({ label: 'user', id: message.author.id });
    value.identities.push({ label: 'channel', id: message.channelId }, { label: 'message', id: message.id });
  };
  return {
    id: 'logging',
    intents: [GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildModeration, GatewayIntentBits.GuildInvites, GatewayIntentBits.GuildVoiceStates,
      GatewayIntentBits.AutoModerationExecution],
    partials: [Partials.Message, Partials.GuildMember],
    async stop() { ++operation; await resets.stop(); await audit.stop(); },
    register(registrar) {
      // Partial SDK messages do not reveal whether an empty attachment list came from the packet.
      registrar.on(Events.Raw, (_context, packet) => {
        if (packet.t !== 'MESSAGE_UPDATE' || !Array.isArray(packet.d.attachments) || typeof packet.d.id !== 'string') return;
        const now = Date.now();
        for (const [id, at] of attachmentUpdates) if (now - at > 10_000) attachmentUpdates.delete(id);
        if (attachmentUpdates.size >= 256) attachmentUpdates.delete(attachmentUpdates.keys().next().value!);
        attachmentUpdates.set(packet.d.id, now);
      }, packet => 'guild_id' in packet.d && typeof packet.d.guild_id === 'string' ? packet.d.guild_id : null);
      registerLogControls(registrar);
      registrar.afterCommand((context, execution) => audit.command(context, execution));
      registrar.afterReset((context, execution) => audit.reset(context, execution));
      resets.register(registrar);
      registrar.command({
        data: new SlashCommandBuilder().setName('logs').setDescription(messages.audit.description)
          .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
          .addSubcommand(sub => sub.setName('setup').setDescription(messages.audit.setupDescription)
            .addChannelOption(option => option.setName('channel').setDescription(messages.audit.channelOption)
              .addChannelTypes(ChannelType.GuildText).setRequired(true)))
          .addSubcommand(sub => sub.setName('status').setDescription(messages.audit.statusDescription))
          .addSubcommand(sub => sub.setName('reset').setDescription(messages.audit.resetDescription))
          .addSubcommand(sub => sub.setName('category').setDescription(messages.audit.categoryDescription)
            .addStringOption(option => option.setName('group').setDescription(messages.audit.categoryOption).setRequired(true)
              .addChoices(...LOG_CATEGORIES.map(value => ({ name: messages.audit.categories[value], value }))))
            .addStringOption(option => option.setName('state').setDescription(messages.audit.stateOption).setRequired(true)
              .addChoices({ name: messages.common.enabled, value: 'on' }, { name: messages.common.disabled, value: 'off' }))),
        userPermissions: PermissionFlagsBits.ManageGuild,
        defer: 'ephemeral',
        async execute(interaction, context) {
          const action = interaction.options.getSubcommand();
          if (action === 'category') {
            const group = interaction.options.getString('group', true), enabled = interaction.options.getString('state', true) === 'on';
            if (!isLogCategory(group)) throw new UserError(messages.common.commandUnavailable);
            settings.setEnabled(group, enabled);
            await replyCommitted(interaction, context, messages.audit.categoryChanged(messages.audit.categories[group], enabled));
          } else if (action === 'setup') {
            const revision = ++operation;
            const selected = interaction.options.getChannel('channel', true);
            const channel = await textChannel(selected.id, context, [...logPermissions, PermissionFlagsBits.AttachFiles]);
            if (revision !== operation) throw new UserError(messages.common.canceled);
            settings.setChannel(channel.id);
            await replyCommitted(interaction, context, messages.common.channelSelected(channel.id));
          } else if (action === 'reset') {
            const revision = settings.revision;
            await resets.ask(interaction, context, messages.audit.resetPrompt, () => {
              settings.setChannel(null);
              ++operation;
              return messages.audit.resetDone;
            }, () => settings.revision === revision);
          } else await interaction.editReply(messages.audit.status(audit.status()));
        },
      });
      registrar.on(Events.MessageDelete, async (context, message) => {
        if (ignore(message) || audit.ignores(message.id) || !audit.accepts('messages')) return;
        const guild = context.client.guilds.cache.get(context.guildId);
        const executorId = message.author && guild
          ? await deletes.resolve(guild as unknown as AuditLogGuild, message.channelId, message.author.id, context.signal) : null;
        if (context.signal.aborted) return;
        const files = attachmentSection(message, messages.audit.fields.files);
        const value = record(executorId ? messages.audit.titles.modDeleted : messages.audit.deleted, 0xdd6565, message.author);
        value.category = 'messages';
        if (executorId) {
          value.items.push({ name: messages.audit.fields.executor, value: messages.audit.user(executorId) });
          value.identities.push({ label: 'executor', id: executorId });
        }
        identity(value, message);
        if (message.partial) value.items.push({ name: messages.audit.fields.attachments, value: messages.audit.unknown });
        value.sections.push({ name: messages.audit.fields.content, value: content(message.content) }, ...(files.section ? [files.section] : []));
        await audit.publish(context, value);
      });
      registrar.on(Events.MessageBulkDelete, async (context, deleted, channel) => {
        if (!audit.accepts('messages')) return;
        const relevant = deleted.filter(message => !ignore(message) && !audit.ignores(message.id));
        if (!relevant.size) return;
        // The audit entry may arrive after the deletion event.
        if (bulkGraceMs > 0) await wait(bulkGraceMs, undefined, { signal: context.signal }).catch(() => {});
        if (context.signal.aborted) return;
        const authors = new Set(relevant.map(message => message.author?.id ?? ''));
        const author = authors.size === 1 && !authors.has('') ? [...authors][0]! : undefined;
        const ban = author ? recent(bans, author, 30_000) : undefined;
        const executorId = recent(bulkDeletes, channel.id, 30_000)?.executorId ?? ban?.executorId;
        const value = record(executorId ? messages.audit.titles.modBulkDeleted : messages.audit.bulkDeleted, 0xdd6565);
        value.category = 'messages';
        if (executorId) {
          value.items.push({ name: messages.audit.fields.executor, value: messages.audit.user(executorId) });
          value.identities.push({ label: 'executor', id: executorId });
        }
        if (author) {
          value.items.push({ name: messages.audit.fields.user, value: messages.audit.user(author) });
          value.identities.push({ label: 'user', id: author });
        }
        value.items.push({ name: messages.audit.fields.channel, value: messages.audit.channel(channel.id) },
          { name: messages.audit.fields.count, value: messages.audit.number(relevant.size) });
        value.identities.push({ label: 'channel', id: channel.id });
        await audit.publish(context, value);
      }, (_deleted, channel) => channel.guildId);
      registrar.on(Events.MessageUpdate, async (context, before, after) => {
        const updatedAt = attachmentUpdates.get(after.id);
        attachmentUpdates.delete(after.id);
        const filesKnown = updatedAt !== undefined && Date.now() - updatedAt <= 10_000;
        if (ignore(after)) return;
        const changed = after.content !== null && before.content !== after.content;
        const filesChanged = before.partial ? filesKnown :
          (before.attachments.size !== after.attachments.size || before.attachments.some(file => !after.attachments.has(file.id)));
        if (!changed && !filesChanged) return;
        const value = record(messages.audit.edited, 0xe0b45e, after.author);
        value.category = 'messages';
        identity(value, after);
        if (changed) value.sections.push({ name: messages.audit.fields.before, value: content(before.content) },
          { name: messages.audit.fields.after, value: content(after.content) });
        if (filesChanged) {
          value.items.push({ name: messages.audit.fields.attachments, value: messages.audit.attachmentChange(before.partial ? null : before.attachments.size, after.attachments.size) });
          for (const files of [...(before.partial ? [] : [attachmentSection(before, messages.audit.fields.beforeFiles)]), attachmentSection(after, messages.audit.fields.afterFiles)]) {
            if (files.section) value.sections.push(files.section);
          }
        } else {
          const files = attachmentSection(after, messages.audit.fields.files);
          if (files.section) value.sections.push(files.section);
        }
        value.messageLink = messageLink(context.guildId, after.channelId, after.id);
        await audit.publish(context, value);
      }, (_before, after) => after.guildId);
      registrar.on(Events.GuildMemberAdd, async (context, member) => {
        if (member.user.bot) return;
        // Without a destination nothing is sent: skip the request and let the next resolution reload counters.
        if (!settings.channel()) { invites.invalidate(); return; }
        const source = await invites.resolve(member.guild as unknown as InviteGuild, context.signal);
        const value = record(messages.audit.joined, 0x6db58c, member.user);
        value.category = 'members';
        value.items.push({ name: messages.audit.fields.invite, value: source === 'vanity' ? messages.audit.vanityInvite
          : source ? messages.audit.inviteValue(source.code, source.inviterId) : messages.audit.unknownInvite });
        value.items.push({ name: messages.audit.fields.user, value: messages.audit.user(member.id) },
          { name: messages.audit.fields.accountCreated, value: messages.audit.time(member.user.createdTimestamp) });
        value.identities.push({ label: 'user', id: member.id });
        if (member.joinedTimestamp !== null) value.items.push({ name: messages.audit.fields.joinedAt, value: messages.audit.time(member.joinedTimestamp) });
        await audit.publish(context, value);
      });
      registrar.on(Events.GuildMemberRemove, async (context, member) => {
        if (member.user.bot || !audit.accepts('members')) return;
        // Kick and ban entries may arrive after the removal; they replace the plain leave record.
        if (removalGraceMs > 0) await wait(removalGraceMs, undefined, { signal: context.signal }).catch(() => {});
        // A prune has no per-member entries; its single record replaces the burst of leaves.
        if (context.signal.aborted || removedRecently(member.id) || Date.now() - prunedAt < 60_000) return;
        const value = record(messages.audit.left, 0xdd6565, member.user);
        value.category = 'members';
        value.items.push({ name: messages.audit.fields.user, value: messages.audit.user(member.id) });
        value.identities.push({ label: 'user', id: member.id });
        if (member.joinedTimestamp !== null) value.items.push({ name: messages.audit.fields.joinedAt, value: messages.audit.time(member.joinedTimestamp) });
        await audit.publish(context, value);
      });
      registrar.on(Events.GuildAuditLogEntryCreate, async (context, entry, guild) => {
        // The leave record is replaced only when the replacing record can actually be sent.
        if (REMOVAL_ACTIONS.has(entry.action) && entry.targetId && settings.enabled('moderation')) {
          removedRecently(entry.targetId); removals.set(entry.targetId, Date.now());
        }
        if (entry.action === AuditLogEvent.MemberPrune && settings.enabled('moderation')) prunedAt = Date.now();
        if (entry.executorId && entry.targetId) {
          if (entry.action === AuditLogEvent.MessageBulkDelete) remember(bulkDeletes, entry.targetId, entry.executorId);
          if (entry.action === AuditLogEvent.MemberBanAdd) remember(bans, entry.targetId, entry.executorId);
        }
        const value = auditEntryRecord(entry as unknown as AuditEntryLike, context.client.user?.id, guild.id);
        if (value) await audit.publish(context, value);
      }, (_entry, guild) => guild.id);
      registrar.on(Events.VoiceStateUpdate, async (context, before, after) => {
        const value = voiceRecord(before, after, context.client.user?.id);
        if (value) await audit.publish(context, value);
      });
      registrar.on(Events.AutoModerationActionExecution, async (context, execution) => {
        if (!audit.accepts('automod')) return;
        const value = autoModRecord(execution, await ruleName(execution.guild, execution.ruleId));
        if (value) await audit.publish(context, value);
      }, execution => execution.guild.id);
      registrar.on(Events.ClientReady, async (context) => {
        const guild = context.client.guilds.cache.get(context.guildId);
        if (guild) await invites.load(guild as unknown as InviteGuild);
      });
      registrar.on(Events.InviteCreate, (_context, invite) => { invites.created(invite); }, invite => invite.guild?.id ?? null);
      registrar.on(Events.InviteDelete, (_context, invite) => { invites.deleted(invite); }, invite => invite.guild?.id ?? null);
    },
  };
}
