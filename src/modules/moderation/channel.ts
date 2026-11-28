import { ChannelType, PermissionFlagsBits, PermissionsBitField, SlashCommandBuilder,
  type SlashCommandChannelOption, type SlashCommandStringOption } from 'discord.js';
import { UserError, type Command } from '../../core/contracts.js';
import type { SqliteStore } from '../../storage/database.js';
import { messages } from '../../messages.js';
import { replyCommitted } from '../command-helpers.js';
import { content } from '../logging/service.js';

const c = messages.channelTools, af = messages.audit.fields;
const lockedPermissions = ['SendMessages', 'SendMessagesInThreads', 'CreatePublicThreads', 'CreatePrivateThreads'] as const;
const lockedBits = lockedPermissions.map(name => PermissionFlagsBits[name]);
const lockChannelOption = (option: SlashCommandChannelOption) => option.setName('channel').setDescription(c.channelOption)
  .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement);
// Discord supports slowmode on text channels, not on announcement channels.
const slowmodeChannelOption = (option: SlashCommandChannelOption) => option.setName('channel').setDescription(c.channelOption)
  .addChannelTypes(ChannelType.GuildText);
const reasonOption = (option: SlashCommandStringOption) =>
  option.setName('reason').setDescription(messages.punishments.reasonOption).setMaxLength(300);

/** The @everyone overwrite as it was before the bot locked the channel; unlock restores exactly this. */
class ChannelLocks {
  constructor(private readonly store: SqliteStore) {}
  get(channelId: string): { allow: bigint; deny: bigint } | undefined {
    const row = this.store.prepare('SELECT everyone_allow, everyone_deny FROM channel_locks WHERE channel_id = ?').get(channelId) as
      { everyone_allow: string; everyone_deny: string } | undefined;
    return row && { allow: BigInt(row.everyone_allow), deny: BigInt(row.everyone_deny) };
  }
  add(channelId: string, allow: bigint, deny: bigint): void {
    this.store.prepare('INSERT INTO channel_locks (channel_id, everyone_allow, everyone_deny, locked_at) VALUES (?, ?, ?, ?)')
      .run(channelId, allow.toString(), deny.toString(), Date.now());
  }
  remove(channelId: string): void { this.store.prepare('DELETE FROM channel_locks WHERE channel_id = ?').run(channelId); }
}

export function createChannelCommand(database: SqliteStore): Command {
  const locks = new ChannelLocks(database), busy = new Set<string>();
  return {
    data: new SlashCommandBuilder().setName('channel').setDescription(c.description)
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
      .addSubcommand(sub => sub.setName('lock').setDescription(c.lock).addChannelOption(lockChannelOption).addStringOption(reasonOption))
      .addSubcommand(sub => sub.setName('unlock').setDescription(c.unlock).addChannelOption(lockChannelOption).addStringOption(reasonOption))
      .addSubcommand(sub => sub.setName('slowmode').setDescription(c.slowmode)
        .addIntegerOption(option => option.setName('seconds').setDescription(c.secondsOption).setRequired(true)
          .addChoices(...c.slowmodeChoices.map(choice => ({ name: choice.name, value: choice.value }))))
        .addChannelOption(slowmodeChannelOption)),
    userPermissions: PermissionFlagsBits.ManageChannels,
    defer: 'ephemeral',
    async execute(interaction, context) {
      const action = interaction.options.getSubcommand();
      const id = interaction.options.getChannel('channel')?.id ?? interaction.channelId;
      const channel = id ? await context.client.channels.fetch(id) : null;
      const types: readonly ChannelType[] = action === 'slowmode' ? [ChannelType.GuildText] : [ChannelType.GuildText, ChannelType.GuildAnnouncement];
      if (!channel || !types.includes(channel.type) || !('guildId' in channel) || channel.guildId !== context.guildId
        || (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildAnnouncement)) {
        throw new UserError(messages.common.selectTextChannel);
      }
      const [me, moderator] = await Promise.all([channel.guild.members.fetchMe(), channel.guild.members.fetch(interaction.user.id)]);
      if (!channel.permissionsFor(moderator).has(PermissionFlagsBits.ManageChannels)) throw new UserError(messages.common.permissionDenied);
      // Discord only lets the bot set overwrite bits it holds itself in the channel.
      const needed = action === 'slowmode' ? [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageChannels]
        : [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.ManageRoles, ...lockedBits];
      if (!channel.permissionsFor(me).has(needed)) throw new UserError(messages.common.botPermissionDenied);
      context.signal.throwIfAborted();
      const reason = interaction.options.getString('reason');
      const auditReason = messages.punishments.auditReason(interaction.user.username, reason);
      const fields = [{ name: af.channel, value: messages.audit.channel(channel.id) }];
      if (action === 'slowmode') {
        const seconds = interaction.options.getInteger('seconds', true);
        await channel.setRateLimitPerUser(seconds, auditReason);
        await replyCommitted(interaction, context, c.slowmodeSet(channel.id, seconds));
        return { audit: { title: messages.audit.titles.slowmode, fields: [...fields,
          { name: af.slowmode, value: seconds ? messages.audit.duration(seconds * 1000) : messages.common.disabled }] } };
      }
      if (busy.has(channel.id)) throw new UserError(messages.common.busy);
      busy.add(channel.id);
      try {
        const everyone = channel.guild.roles.everyone, lock = action === 'lock', saved = locks.get(channel.id);
        if (lock && saved) throw new UserError(c.alreadyLocked);
        if (!lock && !saved) throw new UserError(c.notLocked);
        if (lock) {
          const current = channel.permissionOverwrites.cache.get(everyone.id);
          // Saved first, so a lock that reached Discord can always be undone; rolled back if Discord refuses.
          locks.add(channel.id, current?.allow.bitfield ?? 0n, current?.deny.bitfield ?? 0n);
          try {
            await channel.permissionOverwrites.edit(everyone, Object.fromEntries(lockedPermissions.map(name => [name, false])), { reason: auditReason });
          } catch (error) { locks.remove(channel.id); throw error; }
        } else {
          const allow = new PermissionsBitField(saved!.allow), deny = new PermissionsBitField(saved!.deny);
          await channel.permissionOverwrites.edit(everyone, Object.fromEntries(lockedPermissions.map(name =>
            [name, allow.has(name) ? true : deny.has(name) ? false : null])), { reason: auditReason });
          locks.remove(channel.id);
        }
        await replyCommitted(interaction, context, lock ? c.locked(channel.id) : c.unlocked(channel.id));
        return { audit: { title: lock ? messages.audit.titles.locked : messages.audit.titles.unlocked, fields: [...fields,
          { name: af.reason, value: reason ? content(reason) : messages.punishments.noReason }] } };
      } finally { busy.delete(channel.id); }
    },
  };
}
