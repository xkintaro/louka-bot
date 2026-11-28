import { AttachmentBuilder, ButtonStyle, ComponentType, EmbedBuilder, Events, MessageFlags, PermissionFlagsBits, type ButtonInteraction, type Message } from 'discord.js';
import { UserError, type ExecutionContext, type Registrar } from '../../core/contracts.js';
import { messages } from '../../messages.js';
import { decodeIdentityId, ID_PREFIX, identityText, type LogIdentity, type LogLink } from './record.js';
import { components, identities, idsButton, pageEmbed, prefix, splitPages } from './format.js';
import { LogTextCache, readLog } from './reader.js';
export { attachmentSection, components, fullTextFile, identities, LOG_TEXT_FILE, pageEmbed, splitPages } from './format.js';
export { LogTextCache } from './reader.js';
const ID_FILE = 'kimlikler.txt';

async function sourceLog(interaction: ButtonInteraction, context: ExecutionContext, sourceId?: string): Promise<Message> {
  if (!sourceId) return interaction.message;
  const channel = interaction.channel;
  if (!channel || !channel.isTextBased() || !('guildId' in channel) || channel.guildId !== context.guildId) {
    throw new UserError(messages.audit.logUnavailable);
  }
  const source = await channel.messages.fetch({ message: sourceId, cache: false, force: true });
  if (source.id !== sourceId || source.author.id !== context.client.user!.id || source.guildId !== context.guildId || source.channelId !== interaction.channelId
    || !source.embeds[0] || source.flags.has(MessageFlags.Ephemeral)) throw new UserError(messages.audit.logUnavailable);
  return source;
}

/** Stateless controls: full text is attached to the Discord log, so navigation survives restart. */
export function registerLogControls(registrar: Registrar): void {
  const cache = new LogTextCache();
  registrar.on(Events.InteractionCreate, async (context, interaction) => {
    if (!interaction.isButton() || (!interaction.customId.startsWith(prefix) && !interaction.customId.startsWith(idsButton))) return;
    if (!context.client.user || interaction.message.author.id !== context.client.user.id || !interaction.message.embeds[0]) return;
    if (!interaction.memberPermissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory])) {
      await interaction.reply({ content: messages.common.permissionDenied, flags: MessageFlags.Ephemeral }); return;
    }
    const copying = interaction.customId === idsButton || interaction.customId.startsWith(`${idsButton}:`);
    const privateUpdate = !copying && interaction.message.flags.has(MessageFlags.Ephemeral);
    if (privateUpdate) await interaction.deferUpdate();
    else await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      context.signal.throwIfAborted();
      if (interaction.customId.startsWith(ID_PREFIX)) {
        const values = decodeIdentityId(interaction.customId);
        if (!values) throw new UserError(messages.audit.invalidPage);
        await interaction.editReply({ embeds: [EmbedBuilder.from(interaction.message.embeds[0]!).setTitle(messages.audit.identities)
          .setDescription(identityText(values)).setFields([]).setImage(null).setThumbnail(null).setFooter(null)], allowedMentions: { parse: [] } });
        return;
      }
      const action = copying ? interaction.customId.slice(idsButton.length) : interaction.customId.slice(prefix.length);
      const match = copying ? /^(?::(\d{17,20}))?$/u.exec(action) : /^(\d{1,4})(?::(\d{17,20}))?$/u.exec(action);
      if (!match) throw new UserError(messages.audit.invalidPage);
      const source = await sourceLog(interaction, context, match[copying ? 1 : 2]);
      const text = await readLog(source, context, cache);
      context.signal.throwIfAborted();
      if (copying) {
        const ids = identities(text);
        await interaction.editReply(ids.length <= 3500
          ? ids ? { embeds: [EmbedBuilder.from(source.embeds[0]!).setTitle(messages.audit.identities).setDescription(ids)
            .setFields([]).setImage(null).setThumbnail(null).setFooter(null)], allowedMentions: { parse: [] } }
            : { content: messages.audit.noIdentities, allowedMentions: { parse: [] } }
          : { files: [new AttachmentBuilder(Buffer.from(ids), { name: ID_FILE })], allowedMentions: { parse: [] } });
        return;
      }
      const pages = splitPages(text), page = Number(match[1]);
      if (page >= pages.length) throw new UserError(messages.audit.invalidPage);
      let destination: LogLink | undefined;
      let references: LogIdentity[] | undefined;
      for (const row of source.components) {
        if (row.type !== ComponentType.ActionRow) continue;
        for (const button of row.components) {
          if (button.type === ComponentType.Button && button.customId?.startsWith(ID_PREFIX)) references = decodeIdentityId(button.customId);
          if (button.type === ComponentType.Button && button.style === ButtonStyle.Link && button.label && button.url) {
            destination = { label: button.label, url: button.url };
          }
        }
      }
      const original = EmbedBuilder.from(source.embeds[0]!);
      await interaction.editReply({ embeds: [pageEmbed(original, pages[page]!, page, pages.length)],
        components: components(text, page, pages.length, destination, source.id, references), allowedMentions: { parse: [] } });
    } catch (error) {
      const payload = { content: error instanceof UserError ? error.message : messages.audit.logUnavailable,
        flags: MessageFlags.Ephemeral as const, allowedMentions: { parse: [] as never[] } };
      if (privateUpdate) await interaction.followUp(payload);
      else await interaction.editReply({ content: payload.content, allowedMentions: payload.allowedMentions });
    }
  });
}
