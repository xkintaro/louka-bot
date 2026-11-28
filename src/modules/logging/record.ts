import { EmbedBuilder, type User } from 'discord.js';
import { messages } from '../../messages.js';
import type { LogCategory } from './settings.js';

export interface LogSection { readonly name: string; readonly value: string }
export interface LogLink { readonly label: string; readonly url: string }
export type IdentityLabel = keyof typeof messages.audit.identityLabels;
export interface LogIdentity { readonly label: IdentityLabel; readonly id: string }
export interface AuditRecord {
  readonly title: string;
  readonly color: number;
  readonly at: number;
  readonly actor?: { readonly name: string; readonly iconURL?: string };
  readonly items: LogSection[];
  readonly sections: LogSection[];
  readonly identities: LogIdentity[];
  messageLink?: LogLink;
  category?: LogCategory;
}

export function record(title: string, color: number, user?: (Pick<User, 'id'> & Partial<Pick<User, 'globalName' | 'username' | 'displayAvatarURL'>>) | null, at = Date.now()): AuditRecord {
  const name = user ? (user.globalName ?? user.username ?? user.id).replace(/[\r\n\t\u202a-\u202e\u2066-\u2069]/gu, '').slice(0, 256) || user.id : undefined;
  const iconURL = user?.displayAvatarURL?.({ extension: 'png', forceStatic: true, size: 128 });
  return { title, color, at, ...(name ? { actor: { name, ...(iconURL ? { iconURL } : {}) } } : {}), items: [], sections: [], identities: [] };
}

export function recordEmbed(value: AuditRecord): EmbedBuilder {
  const embed = new EmbedBuilder().setTitle(value.title).setColor(value.color).setTimestamp(value.at).setFields([]);
  if (value.actor) embed.setAuthor({ name: value.actor.name, ...(value.actor.iconURL ? { iconURL: value.actor.iconURL } : {}) });
  return embed;
}

export function recordText(value: AuditRecord): string {
  return [value.items.map(item => messages.audit.listItem(item.name, item.value)).join('\n'),
    ...value.sections.map(section => messages.audit.section(section.name, section.value))].filter(Boolean).join('\n\n');
}

export function identityText(values: readonly LogIdentity[]): string {
  const seen = new Set<string>();
  return values.filter(value => /^\d{17,20}$/u.test(value.id) && !seen.has(value.id) && !!seen.add(value.id))
    .map(value => messages.audit.listItem(messages.audit.identityLabels[value.label], value.id)).join('\n');
}

// Append only: the index is stored in components of already published records.
const labels: readonly IdentityLabel[] = ['user', 'channel', 'message', 'reference', 'targetUser', 'targetChannel', 'targetRole', 'button', 'executor', 'rule'];
// One base36 character per label; decimal digits of older records decode unchanged.
if (labels.length > 36) throw new RangeError(String(labels.length));
export const ID_PREFIX = 'audit:ids:v2:';

/** Small typed metadata travels with the control, independently of display text. */
export function identityId(values: readonly LogIdentity[]): string | undefined {
  const unique = values.filter((value, index) => /^\d{17,20}$/u.test(value.id) && values.findIndex(other => other.id === value.id) === index);
  if (!unique.length) return undefined;
  const result = ID_PREFIX + unique.map(value => `${labels.indexOf(value.label).toString(36)}${BigInt(value.id).toString(36)}`).join('.');
  return result.length <= 100 ? result : undefined;
}

export function decodeIdentityId(id: string): LogIdentity[] | undefined {
  if (!id.startsWith(ID_PREFIX) || id.length > 100) return undefined;
  const values: LogIdentity[] = [];
  for (const part of id.slice(ID_PREFIX.length).split('.')) {
    const index = parseInt(part[0] ?? '', 36);
    if (!/^[0-9a-z]{2,14}$/u.test(part) || !(index < labels.length)) return undefined;
    let number = 0n;
    for (const char of part.slice(1)) number = number * 36n + BigInt(parseInt(char, 36));
    const value = number.toString();
    if (!/^\d{17,20}$/u.test(value)) return undefined;
    values.push({ label: labels[index]!, id: value });
  }
  return values;
}
