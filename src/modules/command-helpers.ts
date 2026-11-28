import { ChannelType, PermissionFlagsBits, type ChatInputCommandInteraction } from 'discord.js';
import { UserError, type ExecutionContext } from '../core/contracts.js';
import { messages } from '../messages.js';

export const gamePermissions = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AddReactions, PermissionFlagsBits.ManageMessages];

export async function textChannel(id: string, context: ExecutionContext, permissions: readonly bigint[]) {
  const channel = await context.client.channels.fetch(id);
  if (!channel || channel.type !== ChannelType.GuildText || channel.guildId !== context.guildId) {
    throw new UserError(messages.common.selectTextChannel);
  }
  const me = await channel.guild.members.fetchMe();
  if (!channel.permissionsFor(me).has(permissions)) throw new UserError(messages.common.botPermissionDenied);
  context.signal.throwIfAborted();
  return channel;
}

/** The mutation is already committed. Delivery failure must not change its outcome. */
export async function replyCommitted(interaction: ChatInputCommandInteraction, context: ExecutionContext, content: string): Promise<void> {
  try { await interaction.editReply({ content, allowedMentions: { parse: [] } }); }
  catch { context.logger.warn(messages.logs.errorReplyFailed(interaction.id)); }
}
