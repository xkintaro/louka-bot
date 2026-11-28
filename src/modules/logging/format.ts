import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, escapeMarkdown, type Message, type PartialMessage } from 'discord.js';
import { messages } from '../../messages.js';
import { identityId, type LogIdentity, type LogLink, type LogSection } from './record.js';

export const LOG_TEXT_FILE = 'kayit.txt';
const PAGE_SIZE = 3500;
/** Message text above either limit is moved to the .txt attachment instead of the card. */
export const LONG_TEXT = { chars: 1500, lines: 20 } as const;
export const MAX_TEXT_BYTES = 262_144;
export const prefix = 'audit:page:';
export const idsButton = 'audit:ids';

/** Preserve every character, avoiding surrogate pairs and escaped Markdown boundaries. */
export function splitPages(text: string): string[] {
  const pages: string[] = [];
  const tokens = [...text.matchAll(/\[(?:\\.|[^\]\\])*\]\(https:\/\/[^\s)]+\)|<[^<>\s]+>/gu)]
    .map(match => ({ start: match.index, end: match.index + match[0].length }));
  let offset = 0;
  while (text.length - offset > PAGE_SIZE) {
    const candidate = text.slice(offset, offset + PAGE_SIZE);
    const newline = candidate.lastIndexOf('\n'), space = candidate.lastIndexOf(' ');
    let length = newline > PAGE_SIZE / 2 ? newline + 1 : space > PAGE_SIZE / 2 ? space + 1 : PAGE_SIZE;
    const token = tokens.find(item => item.start < offset + length && item.end > offset + length && item.end - item.start <= PAGE_SIZE);
    if (token) length = token.start > offset ? token.start - offset : token.end - offset;
    if (/[\uD800-\uDBFF]/u.test(text[offset + length - 1]!)) --length;
    let slashes = 0;
    while (text[offset + length - 1 - slashes] === '\\') ++slashes;
    if (slashes % 2) --length;
    pages.push(text.slice(offset, offset + length)); offset += length;
  }
  pages.push(text.slice(offset));
  return pages;
}

export function identities(text: string): string {
  // Only generated metadata precedes the first section. Message content is never parsed as an identity.
  const blocks = text.split('\n\n');
  const options = blocks.find(block => block.startsWith(messages.audit.section(messages.audit.fields.options, '')));
  const metadata = [blocks[0]!, options].filter(Boolean).join('\n');
  const result: string[] = [], seen = new Set<string>();
  let name = messages.audit.identities as string;
  for (const line of metadata.split('\n')) {
    const label = /^(?:- )?\*\*(.+?):\*\*/u.exec(line);
    if (label) name = label[1]!;
    else {
      const option = /^([^:*\n]+): /u.exec(line);
      if (option) name = option[1]!;
    }
    for (const match of line.matchAll(/`(\d{17,20})`/gu)) {
      if (!seen.has(match[1]!)) { result.push(messages.audit.listItem(name, match[1]!)); seen.add(match[1]!); }
    }
  }
  return result.join('\n');
}

export function components(text: string, page: number, total: number, link?: LogLink, sourceId?: string, references?: readonly LogIdentity[]) {
  const buttons: ButtonBuilder[] = [];
  const suffix = sourceId ? `:${sourceId}` : '';
  if (total > 1) buttons.push(
    new ButtonBuilder().setCustomId(`${prefix}${page - 1}${suffix}`).setLabel(messages.audit.previousPage).setStyle(ButtonStyle.Secondary).setDisabled(page === 0),
    new ButtonBuilder().setCustomId(`${prefix}${page + 1}${suffix}`).setLabel(messages.audit.nextPage).setStyle(ButtonStyle.Secondary).setDisabled(page === total - 1),
  );
  const id = references ? identityId(references) : identities(text) ? `${idsButton}${suffix}` : undefined;
  if (id) buttons.push(new ButtonBuilder().setCustomId(id).setLabel(messages.audit.identities)
    .setStyle(ButtonStyle.Secondary));
  if (link && /^https:\/\/discord\.com\/channels\/[^/]+\/[^/]+\/[^/]+$/u.test(link.url)) buttons.push(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(link.label).setURL(link.url));
  return buttons.length ? [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)] : [];
}

export function pageEmbed(embed: EmbedBuilder, description: string, index: number, total: number): EmbedBuilder {
  const result = EmbedBuilder.from(embed.toJSON()).setFields([]).setDescription(description || null).setImage(null).setThumbnail(null);
  if (total > 1) result.setFooter({ text: messages.audit.page(index + 1, total) });
  return result;
}

export function fullTextFile(text: string): AttachmentBuilder | undefined {
  if (Buffer.byteLength(text, 'utf8') > MAX_TEXT_BYTES) return undefined;
  return new AttachmentBuilder(Buffer.from(text, 'utf8'), { name: LOG_TEXT_FILE });
}

export function safeCdnUrl(value: string): URL | undefined {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      ['cdn.discordapp.com', 'media.discordapp.net'].includes(url.hostname) && url.pathname.startsWith('/attachments/')) return url;
  } catch { /* Invalid external attachment metadata is not a usable URL. */ }
  return undefined;
}

export function attachmentSection(message: Message | PartialMessage, name: string): { section?: LogSection } {
  if (!message.attachments.size) return {};
  const lines: string[] = [];
  for (const file of message.attachments.values()) {
    const label = escapeMarkdown(file.name.replace(/[\r\n\t\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, ''));
    const url = safeCdnUrl(file.url);
    if (!url || url.href.length > 2048) { lines.push(messages.audit.unavailableFile(label)); continue; }
    const href = url.href.replace(/\(/g, '%28').replace(/\)/g, '%29');
    const size = messages.audit.fileSize(file.size);
    lines.push(file.spoiler ? messages.audit.spoilerFileLink(label, href, size) : messages.audit.fileLink(label, href, size));
  }
  return { section: { name, value: lines.join('\n') } };
}
