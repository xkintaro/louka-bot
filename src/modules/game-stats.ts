import type { SqliteStore } from '../storage/database.js';

export interface GameStats {
  readonly countingMoves: number;
  readonly wordChainMoves: number;
}

/** Lifetime totals, independent of resettable game history. */
export class GameStatsService {
  constructor(private readonly store: SqliteStore) {}

  get(userId: string): GameStats {
    const row = this.store.prepare('SELECT counting_moves, word_chain_moves FROM game_stats WHERE user_id = ?')
      .get(userId) as { counting_moves: number; word_chain_moves: number } | undefined;
    return { countingMoves: row?.counting_moves ?? 0, wordChainMoves: row?.word_chain_moves ?? 0 };
  }

  /** Call only inside the accepting game's transaction, after its duplicate checks. */
  record(userId: string, game: 'counting' | 'wordchain'): void {
    const sql = game === 'counting'
      ? 'INSERT INTO game_stats (user_id, counting_moves) VALUES (?, 1) ON CONFLICT(user_id) DO UPDATE SET counting_moves = counting_moves + 1'
      : 'INSERT INTO game_stats (user_id, word_chain_moves) VALUES (?, 1) ON CONFLICT(user_id) DO UPDATE SET word_chain_moves = word_chain_moves + 1';
    this.store.prepare(sql).run(userId);
  }
}
