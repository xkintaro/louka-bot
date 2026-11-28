import { messages } from '../../messages.js';
import { PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { UserError, type BotModule } from '../../core/contracts.js';
import type { ClearAudit } from '../logging/service.js';
import { replyCommitted } from '../command-helpers.js';
import { createChannelCommand } from './channel.js';
import type { SqliteStore } from '../../storage/database.js';

const TWO_WEEKS = 14 * 24 * 60 * 60 * 1000;

/** `/channel` keeps lock state in the database and is registered only when one is given. */
export function createModerationModule(audit?: ClearAudit, database?: SqliteStore): BotModule {
  const activeChannels = new Set<string>();
  return {
    id: 'moderation',
    register(registrar) {
      if (database) registrar.command(createChannelCommand(database));
      registrar.command({
        data: new SlashCommandBuilder().setName('clear').setDescription(messages.moderation.description)
          .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
          .addIntegerOption((option) => option.setName('count').setDescription(messages.moderation.countOption)
            .setMinValue(1).setMaxValue(100).setRequired(true)),
        userPermissions: PermissionFlagsBits.ManageMessages,
        botPermissions: PermissionFlagsBits.ViewChannel | PermissionFlagsBits.ReadMessageHistory | PermissionFlagsBits.ManageMessages,
        defer: 'ephemeral',
        async execute(interaction, context) {
          const count = interaction.options.getInteger('count', true);
          if (!Number.isInteger(count) || count < 1 || count > 100) throw new UserError(messages.moderation.invalidCount);
          const channel = interaction.channel;
          if (!channel || !channel.isTextBased() || channel.isDMBased() || !('bulkDelete' in channel)
            || channel.guildId !== context.guildId) throw new UserError(messages.moderation.textChannelOnly);
          if (activeChannels.has(channel.id)) throw new UserError(messages.moderation.busy);
          activeChannels.add(channel.id);
          try {
            // Bound the selection to messages preceding the command, including during slow requests.
            const recentMessages = await channel.messages.fetch({ limit: count, before: interaction.id, cache: false });
            const now = Date.now();
            const eligible = recentMessages.filter((message) => !message.pinned && now - message.createdTimestamp < TWO_WEEKS);
            const pinned = recentMessages.filter((message) => message.pinned).size;
            const old = recentMessages.filter((message) => !message.pinned && now - message.createdTimestamp >= TWO_WEEKS).size;
            context.signal.throwIfAborted();
            // Single deletion uses the direct endpoint: bulkDelete's single-message return depends on cache.
            let deleted = 0;
            const undoSuppression = audit?.suppress([...eligible.keys()]);
            try {
              if (eligible.size === 1) {
                await channel.messages.delete(eligible.first()!.id);
                deleted = 1;
              } else if (eligible.size > 1) {
                deleted = (await channel.bulkDelete(eligible, true)).size;
              }
            } catch (error) { undoSuppression?.(); throw error; }
            context.logger.info(messages.logs.clearDone, {
              guildId: context.guildId, channelId: channel.id, userId: interaction.user.id,
              interactionId: interaction.id, requested: count, inspected: recentMessages.size, deleted, pinned, old,
            });
            await replyCommitted(interaction, context, messages.moderation.result({ deleted, pinned, old }));
            const f = messages.audit.fields;
            return { audit: { title: messages.audit.cleared, fields: ([
              [f.requested, count], [f.inspected, recentMessages.size], [f.deleted, deleted], [f.pinned, pinned], [f.old, old],
            ] as const).map(([name, value]) => ({ name, value: messages.audit.number(value) })) } };
          } finally {
            activeChannels.delete(channel.id);
          }
        },
      });
    },
  };
}
