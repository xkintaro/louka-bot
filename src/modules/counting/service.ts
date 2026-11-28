import type { SqliteStore } from '../../storage/database.js';
import { GameStatsService } from '../game-stats.js';

export interface CountingState {
  channel_id: string | null;
  last_number: string;
  last_user_id: string | null;
  last_message_id: string | null;
}
export type MoveResult = { kind: 'ignored' } | { kind: 'accepted'; number: string }
  | { kind: 'rejected'; reason: 'number' | 'turn'; expected: string };

export class CountingService {
  private readonly stats: GameStatsService;
  constructor(private readonly store: SqliteStore) { this.stats = new GameStatsService(store); }

  state(): CountingState {
    return this.store.prepare('SELECT channel_id, last_number, last_user_id, last_message_id FROM counting_game WHERE id = 1').get() as CountingState;
  }

  setChannel(channelId: string | null): void {
    this.store.prepare('UPDATE counting_game SET channel_id = ? WHERE id = 1').run(channelId);
  }

  reset(interactionId: string): void {
    this.store.transaction(() => {
      const state = this.state();
      // Keep a boundary so pre-reset messages cannot return as fresh moves.
      const seen = this.store.prepare('SELECT last_seen_message_id FROM counting_game WHERE id = 1').get() as { last_seen_message_id: string | null };
      const cutoff = [state.last_message_id, seen.last_seen_message_id, interactionId]
        .reduce<string>((latest, id) => id && BigInt(id) > BigInt(latest) ? id : latest, interactionId);
      this.store.prepare('DELETE FROM counting_moves').run();
      this.store.prepare("UPDATE counting_game SET last_number = '0', last_user_id = NULL, last_message_id = ?, last_seen_message_id = ? WHERE id = 1").run(cutoff, cutoff);
    });
  }

  play(input: { channelId: string; userId: string; messageId: string; content: string }): MoveResult {
    if (this.state().channel_id !== input.channelId) return { kind: 'ignored' };
    return this.store.transaction((): MoveResult => {
      const state = this.state();
      if (state.channel_id !== input.channelId) return { kind: 'ignored' };
      if (this.store.prepare('SELECT 1 FROM counting_moves WHERE message_id = ?').get(input.messageId)) return { kind: 'ignored' };
      // Every decision advances the boundary, including rejected moves.
      const seen = this.store.prepare('SELECT last_seen_message_id FROM counting_game WHERE id = 1').get() as { last_seen_message_id: string | null };
      if (seen.last_seen_message_id && BigInt(input.messageId) <= BigInt(seen.last_seen_message_id)) return { kind: 'ignored' };
      this.store.prepare('UPDATE counting_game SET last_seen_message_id = ? WHERE id = 1').run(input.messageId);
      const expected = (BigInt(state.last_number) + 1n).toString();
      if (state.last_user_id === input.userId) return { kind: 'rejected', reason: 'turn', expected };
      const content = input.content.trim();
      if (!/^[1-9][0-9]{0,99}$/.test(content) || content !== expected) {
        return { kind: 'rejected', reason: 'number', expected };
      }
      this.store.prepare('INSERT OR IGNORE INTO users (user_id) VALUES (?)').run(input.userId);
      this.store.prepare('INSERT INTO counting_moves (message_id, user_id, channel_id, number) VALUES (?, ?, ?, ?)')
        .run(input.messageId, input.userId, input.channelId, content);
      this.store.prepare('UPDATE counting_game SET last_number = ?, last_user_id = ?, last_message_id = ? WHERE id = 1')
        .run(content, input.userId, input.messageId);
      this.stats.record(input.userId, 'counting');
      return { kind: 'accepted', number: content };
    });
  }
}
