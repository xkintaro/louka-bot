import { ChannelType, PermissionFlagsBits, type ChatInputCommandInteraction, type Interaction } from 'discord.js';
import { UserError, type CommandPolicy, type ExecutionContext } from '../core/contracts.js';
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

/**
 * Access to commands reserved for bot administrators (currently /counting and /wordchain). Without a BOT_ADMINS list,
 * Discord's Manage Server permission decides. With a list, only the listed users do, whatever their Discord
 * permissions, so the command is not hidden by default.
 */
export function adminAccess(admins: ReadonlySet<string>) {
  const listed = admins.size > 0;
  const allowed = (interaction: Pick<Interaction, 'user' | 'memberPermissions'>) =>
    listed ? admins.has(interaction.user.id) : !!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild);
  const policy: CommandPolicy = interaction => { if (!allowed(interaction)) throw new UserError(messages.common.permissionDenied); };
  return {
    allowed,
    defaultMemberPermissions: listed ? null : PermissionFlagsBits.ManageGuild,
    command: listed ? { policies: [policy] } : { userPermissions: PermissionFlagsBits.ManageGuild },
  };
}
