import type { SqliteStore } from '../../storage/database.js';
import { GameStatsService } from '../game-stats.js';
import { loadDictionary, normalizeWord } from './dictionary.js';

export interface WordChainState {
  channel_id: string | null;
  last_word: string | null;
  last_user_id: string | null;
  last_message_id: string | null;
}
export type WordMoveResult = { kind: 'ignored' } | { kind: 'accepted'; word: string }
  | { kind: 'rejected'; reason: 'turn' | 'format' | 'dictionary' | 'letter' | 'used' };

export function nextLetter(word: string | null): string | null {
  const letter = word?.slice(-1) ?? null;
  if (letter === 'ğ') return 'g';
  if (letter === 'â') return 'a';
  if (letter === 'î') return 'i';
  if (letter === 'û') return 'u';
  return letter;
}

export class WordChainService {
  private readonly stats: GameStatsService;
  constructor(private readonly store: SqliteStore, private readonly contains: (word: string) => boolean = (word) => loadDictionary().has(word)) {
    this.stats = new GameStatsService(store);
  }

  state(): WordChainState {
    return this.store.prepare('SELECT channel_id, last_word, last_user_id, last_message_id FROM word_chain_game WHERE id = 1').get() as WordChainState;
  }

  totalWords(): number {
    return (this.store.prepare('SELECT COUNT(*) AS total FROM word_chain_moves').get() as { total: number }).total;
  }

  setChannel(channelId: string | null): void {
    this.store.prepare('UPDATE word_chain_game SET channel_id = ? WHERE id = 1').run(channelId);
  }

  /** Whether wrong and off-topic messages get a text reply; reactions are always sent. */
  replies(): boolean {
    return (this.store.prepare('SELECT replies FROM word_chain_game WHERE id = 1').get() as { replies: number }).replies === 1;
  }

  setReplies(enabled: boolean): void {
    this.store.prepare('UPDATE word_chain_game SET replies = ? WHERE id = 1').run(enabled ? 1 : 0);
  }

  reset(interactionId: string): void {
    this.store.transaction(() => {
      const state = this.state();
      const seen = this.store.prepare('SELECT last_seen_message_id FROM word_chain_game WHERE id = 1').get() as { last_seen_message_id: string | null };
      const cutoff = [state.last_message_id, seen.last_seen_message_id, interactionId]
        .reduce<string>((latest, id) => id && BigInt(id) > BigInt(latest) ? id : latest, interactionId);
      this.store.prepare('DELETE FROM word_chain_moves').run();
      this.store.prepare('UPDATE word_chain_game SET last_word = NULL, last_user_id = NULL, last_message_id = ?, last_seen_message_id = ? WHERE id = 1').run(cutoff, cutoff);
    });
  }

  play(input: { channelId: string; userId: string; messageId: string; content: string }): WordMoveResult {
    if (this.state().channel_id !== input.channelId) return { kind: 'ignored' };
    return this.store.transaction((): WordMoveResult => {
      const state = this.state();
      if (state.channel_id !== input.channelId) return { kind: 'ignored' };
      // Every decision advances the boundary, including rejected moves.
      const seen = this.store.prepare('SELECT last_seen_message_id FROM word_chain_game WHERE id = 1').get() as { last_seen_message_id: string | null };
      if (seen.last_seen_message_id && BigInt(input.messageId) <= BigInt(seen.last_seen_message_id)) return { kind: 'ignored' };
      this.store.prepare('UPDATE word_chain_game SET last_seen_message_id = ? WHERE id = 1').run(input.messageId);
      if (state.last_user_id === input.userId) return { kind: 'rejected', reason: 'turn' };
      const word = normalizeWord(input.content);
      if (!word) return { kind: 'rejected', reason: 'format' };
      if (!this.contains(word)) return { kind: 'rejected', reason: 'dictionary' };
      const expected = nextLetter(state.last_word);
      const firstLetter = nextLetter(word[0]!);
      if (expected && firstLetter !== expected) return { kind: 'rejected', reason: 'letter' };
      if (this.store.prepare('SELECT 1 FROM word_chain_moves WHERE word = ?').get(word)) return { kind: 'rejected', reason: 'used' };
      this.store.prepare('INSERT OR IGNORE INTO users (user_id) VALUES (?)').run(input.userId);
      this.store.prepare('INSERT INTO word_chain_moves (message_id, user_id, channel_id, word) VALUES (?, ?, ?, ?)')
        .run(input.messageId, input.userId, input.channelId, word);
      this.store.prepare('UPDATE word_chain_game SET last_word = ?, last_user_id = ?, last_message_id = ? WHERE id = 1')
        .run(word, input.userId, input.messageId);
      this.stats.record(input.userId, 'wordchain');
      return { kind: 'accepted', word };
    });
  }
}
