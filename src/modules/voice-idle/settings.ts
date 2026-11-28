import type { SqliteStore } from '../../storage/database.js';

export class VoiceIdleSettings {
  constructor(private readonly store: SqliteStore) {}

  channel(): string | null {
    return this.state().channelId;
  }

  state(): { channelId: string | null; enabled: boolean } {
    const row = this.store.prepare('SELECT channel_id, enabled FROM voice_idle_settings WHERE id = 1').get() as { channel_id: string | null; enabled: number };
    return { channelId: row.channel_id, enabled: row.enabled === 1 && row.channel_id !== null };
  }

  setChannel(channelId: string | null): void {
    this.store.prepare('UPDATE voice_idle_settings SET channel_id = ?, enabled = ? WHERE id = 1').run(channelId, channelId ? 1 : 0);
  }

}
