import type { SqliteStore } from '../../storage/database.js';

export type CaseKind = 'warn' | 'timeout' | 'untimeout' | 'kick' | 'ban' | 'unban';
export interface ModerationCase {
  readonly caseId: number;
  readonly kind: CaseKind;
  readonly userId: string;
  readonly moderatorId: string;
  readonly reason: string | null;
  readonly durationMs: number | null;
  readonly createdAt: number;
  readonly removed: boolean;
}
export interface WarningPolicy { readonly threshold: number; readonly durationMs: number }
export interface NewCase {
  readonly kind: CaseKind; readonly userId: string; readonly moderatorId: string; readonly reason: string | null;
  readonly durationMs?: number | null; readonly automatic?: boolean;
}

interface Row {
  case_id: number; kind: CaseKind; user_id: string; moderator_id: string; reason: string | null;
  duration_ms: number | null; created_at: number; removed_at: number | null;
}
const map = (row: Row): ModerationCase => ({ caseId: row.case_id, kind: row.kind, userId: row.user_id, moderatorId: row.moderator_id,
  reason: row.reason, durationMs: row.duration_ms, createdAt: row.created_at, removed: row.removed_at !== null });

export class ModerationCases {
  constructor(private readonly store: SqliteStore) {}

  add(input: NewCase, at = Date.now()): number {
    const result = this.store.prepare('INSERT INTO moderation_cases (kind, user_id, moderator_id, reason, duration_ms, automatic, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(input.kind, input.userId, input.moderatorId, input.reason, input.durationMs ?? null, input.automatic ? 1 : 0, at);
    return Number(result.lastInsertRowid);
  }

  activeWarnings(userId: string): ModerationCase[] {
    return (this.store.prepare("SELECT * FROM moderation_cases WHERE user_id = ? AND kind = 'warn' AND removed_at IS NULL ORDER BY case_id DESC")
      .all(userId) as Row[]).map(map);
  }

  activeWarning(caseId: number): ModerationCase | undefined {
    const row = this.store.prepare("SELECT * FROM moderation_cases WHERE case_id = ? AND kind = 'warn' AND removed_at IS NULL").get(caseId) as Row | undefined;
    return row && map(row);
  }

  /** Active warnings given after the user's last automatic punishment; each warning counts toward one punishment only. */
  warningsSinceAutomatic(userId: string): number {
    return (this.store.prepare(`SELECT COUNT(*) AS n FROM moderation_cases WHERE user_id = ? AND kind = 'warn' AND removed_at IS NULL
      AND case_id > COALESCE((SELECT MAX(case_id) FROM moderation_cases WHERE user_id = ? AND automatic = 1), 0)`).get(userId, userId) as { n: number }).n;
  }

  history(userId: string): ModerationCase[] {
    return (this.store.prepare('SELECT * FROM moderation_cases WHERE user_id = ? ORDER BY case_id DESC').all(userId) as Row[]).map(map);
  }

  /** Marks an active warning as removed. Other case kinds are permanent history. */
  removeWarning(caseId: number, by: string, reason: string | null = null, at = Date.now()): ModerationCase | undefined {
    return this.store.transaction(() => {
      const found = this.activeWarning(caseId);
      if (!found) return undefined;
      this.store.prepare('UPDATE moderation_cases SET removed_at = ?, removed_by = ?, removed_reason = ? WHERE case_id = ?').run(at, by, reason, caseId);
      return found;
    });
  }

  policy(): WarningPolicy | null {
    const row = this.store.prepare('SELECT threshold, duration_ms FROM warning_policy WHERE id = 1').get() as { threshold: number | null; duration_ms: number | null };
    return row.threshold && row.duration_ms ? { threshold: row.threshold, durationMs: row.duration_ms } : null;
  }

  setPolicy(policy: WarningPolicy | null): void {
    this.store.prepare('UPDATE warning_policy SET threshold = ?, duration_ms = ? WHERE id = 1').run(policy?.threshold ?? null, policy?.durationMs ?? null);
  }
}
