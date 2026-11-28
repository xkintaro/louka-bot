import { randomBytes } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { ApplicationCommandOptionType, AttachmentBuilder, ChannelType, PermissionFlagsBits, escapeMarkdown,
  type CommandInteractionOption, type MessageCreateOptions } from 'discord.js';
import type { CommandExecution, ExecutionContext, ResetExecution } from '../../core/contracts.js';
import { isTransientNetworkError } from '../../core/network-errors.js';
import { messages } from '../../messages.js';
import type { LoggingSettings, LogCategory } from './settings.js';
import { components, fullTextFile, LOG_TEXT_FILE, LONG_TEXT, pageEmbed, splitPages } from './format.js';
import { identityId, identityText, record, recordEmbed, recordText, type AuditRecord, type LogLink } from './record.js';

export interface ClearAudit { suppress(ids: readonly string[]): () => void }
/** Command records of these roots belong to the moderation group. */
export const MODERATION_COMMANDS: ReadonlySet<string> = new Set(['clear', 'warn', 'timeout', 'kick', 'ban', 'history', 'channel']);
export const logPermissions = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks];

export class AuditLogService implements ClearAudit {
  private queue: Promise<void> = Promise.resolve();
  private pending = 0;
  private dropped = 0;
  private lastSuccess: number | null = null;
  private lastError: string | null = null;
  private closed = false;
  private readonly suppressed = new Map<string, number>();
  constructor(readonly settings: LoggingSettings) {}
  status() {
    return { channelId: this.settings.channel(), pending: this.pending, dropped: this.dropped, lastSuccess: this.lastSuccess, lastError: this.lastError,
      disabled: this.settings.disabled().map(category => messages.audit.categories[category]) };
  }
  /** Cheap pre-check so handlers can skip network lookups for records that would be dropped. */
  accepts(category: LogCategory): boolean { return !!this.settings.channel() && this.settings.enabled(category); }

  suppress(ids: readonly string[]): () => void {
    this.prune();
    const expires = Date.now() + 120_000;
    for (const id of ids) this.suppressed.set(id, expires);
    while (this.suppressed.size > 10_000) this.suppressed.delete(this.suppressed.keys().next().value!);
    return () => { for (const id of ids) if (this.suppressed.get(id) === expires) this.suppressed.delete(id); };
  }
  ignores(id: string): boolean { this.prune(); return this.suppressed.has(id); }

  publish(context: ExecutionContext, value: AuditRecord, finalDestination?: string): Promise<void> {
    const destination = finalDestination ?? this.settings.channel(), revision = this.settings.destinationRevision;
    if (!destination || this.closed || context.signal.aborted) return Promise.resolve();
    if (value.category && !this.settings.enabled(value.category)) return Promise.resolve();
    if (this.pending >= 100) {
      this.failed(messages.audit.deliveryErrors.full); context.logger.warn(messages.logs.auditQueueFull); return Promise.resolve();
    }
    const valid = () => !this.closed && !context.signal.aborted && (finalDestination !== undefined
      || (this.settings.destinationRevision === revision && this.settings.channel() === destination));
    ++this.pending;
    const task = this.queue.then(async () => {
      if (!valid()) { this.failed(messages.common.canceled); return; }
      try {
        const channel = await context.client.channels.fetch(destination);
        if (!channel || channel.type !== ChannelType.GuildText || channel.guildId !== context.guildId) {
          this.failed(messages.audit.deliveryErrors.unavailable); return;
        }
        const me = await channel.guild.members.fetchMe();
        if (!valid()) { this.failed(messages.common.canceled); return; }
        if (!channel.permissionsFor(me).has(logPermissions)) { this.failed(messages.audit.deliveryErrors.permission); return; }
        const send = async (payload: MessageCreateOptions) => {
          const nonce = randomBytes(12).toString('hex');
          for (let attempt = 0; ; ++attempt) {
            if (!valid()) throw new Error(messages.common.canceled);
            try { await channel.send({ ...payload, nonce, enforceNonce: true }); return; }
            catch (error) {
              if (attempt || !isTransientNetworkError(error) || !valid()) throw error;
              await wait(300, undefined, { signal: context.signal });
            }
          }
        };
        const text = recordText(value), embed = recordEmbed(value);
        // Long text is not paginated: the card keeps its metadata and the whole text goes to a .txt attachment.
        const shown = fileView(value);
        const file = shown && channel.permissionsFor(me).has(PermissionFlagsBits.AttachFiles) ? fullTextFile(text) : undefined;
        const shownText = file && shown ? recordText(shown) : text, pages = splitPages(shownText);
        const ids = identityText(value.identities);
        const identityFile = ids && !identityId(value.identities)
          ? new AttachmentBuilder(Buffer.from(ids), { name: 'kimlikler.txt' }) : undefined;
        if (pages.length > 1) {
          // Fallback without Attach Files permission (or above the file limit): consecutive cards, nothing truncated.
          for (const [index, page] of pages.entries()) await send({ embeds: [pageEmbed(embed, page, index, pages.length)],
            components: components(page, 0, 1, value.messageLink, undefined, value.identities),
            ...(index === 0 && identityFile ? { files: [identityFile] } : {}), allowedMentions: { parse: [] } });
        } else {
          const files = [file, identityFile].filter((item): item is AttachmentBuilder => !!item);
          await send({ embeds: [pageEmbed(embed, pages[0]!, 0, 1)],
            components: components(shownText, 0, 1, value.messageLink, undefined, value.identities),
            ...(files.length ? { files } : {}), allowedMentions: { parse: [] } });
        }
        this.lastSuccess = Date.now();
      } catch (error) {
        this.failed(messages.audit.deliveryErrors.network);
        context.logger.warn(messages.logs.auditSendFailed, {
          name: error instanceof Error ? error.name : undefined,
          code: error && typeof error === 'object' && 'code' in error ? error.code : undefined,
        });
      }
    }).finally(() => { --this.pending; });
    this.queue = task.catch(() => {});
    return this.queue;
  }

  command(context: ExecutionContext, execution: CommandExecution): void {
    const { interaction, outcome, summary, reason } = execution;
    const value = record(summary?.title ?? messages.audit.commandUsed,
      outcome === 'completed' ? 0x6db58c : outcome === 'rejected' ? 0xe0b45e : 0xdd6565,
      interaction.user, interaction.createdTimestamp ?? Date.now());
    value.category = MODERATION_COMMANDS.has(interaction.commandName) ? 'moderation' : 'commands';
    const path = [interaction.commandName], options: string[] = [];
    const visit = (data: readonly CommandInteractionOption[]) => {
      for (const option of data) {
        if (option.type === ApplicationCommandOptionType.Subcommand || option.type === ApplicationCommandOptionType.SubcommandGroup) {
          path.push(option.name); visit(option.options ?? []); continue;
        }
        let display = option.type === ApplicationCommandOptionType.String || option.type === ApplicationCommandOptionType.Attachment
          ? messages.audit.hiddenOption : option.value ?? messages.audit.unknown;
        if (typeof option.value === 'string') {
          if (option.type === ApplicationCommandOptionType.User) {
            display = messages.audit.user(option.value); value.identities.push({ label: 'targetUser', id: option.value });
          } else if (option.type === ApplicationCommandOptionType.Channel) {
            display = messages.audit.channel(option.value); value.identities.push({ label: 'targetChannel', id: option.value });
          } else if (option.type === ApplicationCommandOptionType.Role || option.type === ApplicationCommandOptionType.Mentionable) {
            const role = option.type === ApplicationCommandOptionType.Role || !!option.role;
            display = role ? messages.audit.role(option.value) : messages.audit.user(option.value);
            value.identities.push({ label: role ? 'targetRole' : 'targetUser', id: option.value });
          }
        }
        const name = messages.audit.optionLabels[option.name as keyof typeof messages.audit.optionLabels] ?? escapeMarkdown(option.name);
        options.push(messages.audit.option(name, display));
      }
    };
    visit(interaction.options.data);
    const f = messages.audit.fields;
    value.identities.unshift({ label: 'user', id: interaction.user.id }, { label: 'reference', id: interaction.id });
    if (interaction.channelId) value.identities.push({ label: 'channel', id: interaction.channelId });
    value.items.push({ name: f.user, value: messages.audit.user(interaction.user.id) },
      { name: f.channel, value: interaction.channelId ? messages.audit.channel(interaction.channelId) : messages.audit.unknown },
      { name: f.command, value: interaction.commandId && /^\d{17,20}$/u.test(interaction.commandId)
        ? messages.audit.commandMention(path, interaction.commandId) : messages.audit.code(messages.audit.commandPath(path)) },
      { name: f.outcome, value: messages.audit.commandOutcomes[outcome] });
    if (reason) value.items.push({ name: f.reason, value: content(reason) });
    if (summary) value.items.push(...summary.fields);
    if (options.length && !summary) value.sections.push({ name: f.options, value: options.join('\n') });
    void this.publish(context, value);
  }

  reset(context: ExecutionContext, execution: ResetExecution): void {
    const { interaction, outcome, reason, buttonId } = execution;
    const value = record(messages.audit.resetTitle, outcome === 'confirmed' ? 0x6db58c : outcome === 'failed' ? 0xdd6565 : 0xe0b45e, interaction.user);
    value.category = MODERATION_COMMANDS.has(interaction.commandName) ? 'moderation' : 'commands';
    value.items.push({ name: messages.audit.fields.user, value: messages.audit.user(interaction.user.id) },
      { name: messages.audit.fields.command, value: messages.audit.commandPath([interaction.commandName, 'reset']) },
      { name: messages.audit.fields.outcome, value: messages.audit.resetOutcomes[outcome] });
    if (reason) value.items.push({ name: messages.audit.fields.reason, value: content(reason) });
    value.identities.push({ label: 'user', id: interaction.user.id }, { label: 'reference', id: interaction.id });
    if (interaction.channelId) {
      value.items.push({ name: messages.audit.fields.channel, value: messages.audit.channel(interaction.channelId) });
      value.identities.push({ label: 'channel', id: interaction.channelId });
    }
    if (buttonId) value.identities.push({ label: 'button', id: buttonId });
    const finalDestination = interaction.commandName === 'logs' && outcome === 'confirmed' ? this.settings.previousChannel ?? undefined : undefined;
    void this.publish(context, value, finalDestination);
  }

  async flush(): Promise<void> { await this.queue; }
  async stop(): Promise<void> { this.closed = true; await this.queue; this.suppressed.clear(); }
  private failed(reason: string): void { ++this.dropped; this.lastError = reason; }
  private prune(): void { const now = Date.now(); for (const [id, expires] of this.suppressed) if (expires <= now) this.suppressed.delete(id); }
}

const TEXT_SECTIONS: ReadonlySet<string> = new Set([messages.audit.fields.content, messages.audit.fields.before, messages.audit.fields.after]);

/** The card shown when the text goes to the attachment, or undefined when the card can carry the whole text. */
export function fileView(value: AuditRecord): AuditRecord | undefined {
  const text = value.sections.filter(section => TEXT_SECTIONS.has(section.name)).map(section => section.value).join('\n');
  const long = text.length > LONG_TEXT.chars || text.split('\n').length > LONG_TEXT.lines;
  if (!long && splitPages(recordText(value)).length === 1) return undefined;
  const view: AuditRecord = { ...value, items: [...value.items, { name: messages.audit.fields.content, value: messages.audit.code(LOG_TEXT_FILE) }],
    sections: value.sections.filter(section => !TEXT_SECTIONS.has(section.name)) };
  return splitPages(recordText(view)).length > 1 ? { ...view, sections: [] } : view;
}

export function messageLink(guildId: string, channelId: string, messageId: string): LogLink {
  return { label: messages.audit.goToMessage, url: `https://discord.com/channels/${guildId}/${channelId}/${messageId}` };
}

export function content(value: string | null): string {
  if (value === null) return messages.audit.unknown;
  if (!value.trim()) return messages.audit.empty;
  // Masked links, headings, lists and quotes are neutralized too: user text must not render as a disguised link in a log.
  const cleaned = value.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, '');
  return escapeMarkdown(cleaned, { heading: true, bulletedList: true, numberedList: true, maskedLink: true })
    .replace(/^(\s*)>/gmu, '$1\\>') || messages.audit.empty;
}
