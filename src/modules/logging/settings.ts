import type { SqliteStore } from '../../storage/database.js';

export const LOG_CATEGORIES = ['messages', 'members', 'moderation', 'voice', 'channels', 'roles', 'server',
  'invites', 'expressions', 'automod', 'commands'] as const;
export type LogCategory = typeof LOG_CATEGORIES[number];
export const isLogCategory = (value: string): value is LogCategory => (LOG_CATEGORIES as readonly string[]).includes(value);

export class LoggingSettings {
  revision = 0;
  destinationRevision = 0;
  previousChannel: string | null = null;
  constructor(private readonly store: SqliteStore) {}

  channel(): string | null {
    return (this.store.prepare('SELECT channel_id FROM logging_settings WHERE id = 1').get() as { channel_id: string | null }).channel_id;
  }

  setChannel(channelId: string | null): void {
    const previous = this.channel();
    this.store.prepare('UPDATE logging_settings SET channel_id = ? WHERE id = 1').run(channelId);
    ++this.revision;
    this.previousChannel = previous;
    if (previous !== channelId) ++this.destinationRevision;
  }

  /** Groups are enabled unless explicitly turned off. */
  enabled(category: LogCategory): boolean {
    const row = this.store.prepare('SELECT enabled FROM logging_categories WHERE category = ?').get(category) as { enabled: number } | undefined;
    return row?.enabled !== 0;
  }

  setEnabled(category: LogCategory, enabled: boolean): void {
    this.store.prepare('INSERT INTO logging_categories (category, enabled) VALUES (?, ?) ON CONFLICT(category) DO UPDATE SET enabled = excluded.enabled')
      .run(category, enabled ? 1 : 0);
  }

  disabled(): LogCategory[] {
    const rows = this.store.prepare('SELECT category FROM logging_categories WHERE enabled = 0').all() as Array<{ category: string }>;
    const off = new Set(rows.map(row => row.category));
    return LOG_CATEGORIES.filter(category => off.has(category));
  }
}
