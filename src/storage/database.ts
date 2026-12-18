import { messages } from '../messages.js';
import Database from 'better-sqlite3';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { backupExisting, latestBackupAt, snapshot } from './backup.js';

/**
 * Append only: an applied migration's SQL must never change (its checksum is stored). Add new versions at the end.
 * Version 1 is the complete schema of the first public release; earlier development versions were squashed into it.
 */
export const migrations = [{ version: 1, sql: `
  CREATE TABLE users (
    user_id TEXT PRIMARY KEY CHECK(length(user_id) BETWEEN 17 AND 20 AND user_id NOT GLOB '*[^0-9]*'),
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
  ) STRICT;

  CREATE TABLE game_stats (
    user_id TEXT PRIMARY KEY REFERENCES users(user_id),
    counting_moves INTEGER NOT NULL DEFAULT 0 CHECK(counting_moves BETWEEN 0 AND 9007199254740991),
    word_chain_moves INTEGER NOT NULL DEFAULT 0 CHECK(word_chain_moves BETWEEN 0 AND 9007199254740991)
  ) STRICT;

  CREATE TABLE counting_game (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    channel_id TEXT,
    last_number TEXT NOT NULL DEFAULT '0',
    last_user_id TEXT REFERENCES users(user_id),
    last_message_id TEXT,
    last_seen_message_id TEXT
  ) STRICT;
  INSERT INTO counting_game (id) VALUES (1);
  CREATE TABLE counting_moves (
    message_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(user_id),
    channel_id TEXT NOT NULL,
    number TEXT NOT NULL,
    accepted_at INTEGER NOT NULL DEFAULT (unixepoch())
  ) STRICT;
  CREATE INDEX counting_moves_user ON counting_moves(user_id);

  CREATE TABLE word_chain_game (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    channel_id TEXT,
    last_word TEXT,
    last_user_id TEXT REFERENCES users(user_id),
    last_message_id TEXT,
    last_seen_message_id TEXT
  ) STRICT;
  INSERT INTO word_chain_game (id) VALUES (1);
  CREATE TABLE word_chain_moves (
    message_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(user_id),
    channel_id TEXT NOT NULL,
    word TEXT NOT NULL UNIQUE,
    accepted_at INTEGER NOT NULL DEFAULT (unixepoch())
  ) STRICT;
  CREATE INDEX word_chain_moves_user ON word_chain_moves(user_id);

  CREATE TABLE voice_idle_settings (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    channel_id TEXT CHECK(channel_id IS NULL OR (length(channel_id) BETWEEN 17 AND 20 AND channel_id NOT GLOB '*[^0-9]*')),
    enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0, 1))
  ) STRICT;
  INSERT INTO voice_idle_settings (id, enabled) VALUES (1, 0);

  CREATE TABLE logging_settings (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    channel_id TEXT CHECK(channel_id IS NULL OR (length(channel_id) BETWEEN 17 AND 20 AND channel_id NOT GLOB '*[^0-9]*'))
  ) STRICT;
  INSERT INTO logging_settings (id) VALUES (1);
  CREATE TABLE logging_categories (
    category TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL CHECK(enabled IN (0, 1))
  ) STRICT;

  CREATE TABLE moderation_cases (
    case_id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK(kind IN ('warn', 'timeout', 'untimeout', 'kick', 'ban', 'unban')),
    user_id TEXT NOT NULL CHECK(length(user_id) BETWEEN 17 AND 20 AND user_id NOT GLOB '*[^0-9]*'),
    moderator_id TEXT NOT NULL CHECK(length(moderator_id) BETWEEN 17 AND 20 AND moderator_id NOT GLOB '*[^0-9]*'),
    reason TEXT,
    duration_ms INTEGER CHECK(duration_ms IS NULL OR duration_ms > 0),
    created_at INTEGER NOT NULL,
    removed_at INTEGER,
    removed_by TEXT,
    automatic INTEGER NOT NULL DEFAULT 0 CHECK(automatic IN (0, 1)),
    removed_reason TEXT
  ) STRICT;
  CREATE INDEX moderation_cases_user ON moderation_cases(user_id, case_id);
  CREATE TABLE warning_policy (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    threshold INTEGER CHECK(threshold IS NULL OR threshold BETWEEN 2 AND 10),
    duration_ms INTEGER CHECK(duration_ms IS NULL OR duration_ms BETWEEN 60000 AND 2419200000),
    CHECK((threshold IS NULL) = (duration_ms IS NULL))
  ) STRICT;
  INSERT INTO warning_policy (id) VALUES (1);
  CREATE TABLE channel_locks (
    channel_id TEXT PRIMARY KEY CHECK(length(channel_id) BETWEEN 17 AND 20 AND channel_id NOT GLOB '*[^0-9]*'),
    everyone_allow TEXT NOT NULL,
    everyone_deny TEXT NOT NULL,
    locked_at INTEGER NOT NULL
  ) STRICT;
` }, {
  // Unused since the replies switch moved to WORDCHAIN_REPLIES; kept because applied migrations never change.
  version: 2, sql: `
  ALTER TABLE word_chain_game ADD COLUMN replies INTEGER NOT NULL DEFAULT 1 CHECK(replies IN (0, 1));
` }] as const;

export function migrate(db: Database.Database): void {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, checksum TEXT NOT NULL) STRICT');
  db.transaction(() => {
    const applied = db.prepare('SELECT version, checksum FROM schema_migrations ORDER BY version').all() as Array<{version: number; checksum: string}>;
    for (const row of applied) {
      const migration = migrations.find((entry) => entry.version === row.version);
      if (!migration || checksum(migration.sql) !== row.checksum) throw new Error(messages.errors.storage.migrationMismatch);
    }
    for (const migration of migrations) {
      if (applied.some((row) => row.version === migration.version)) continue;
      db.exec(migration.sql);
      db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(migration.version, checksum(migration.sql));
    }
  }).immediate();
}
function checksum(sql: string): string { return createHash('sha256').update(sql).digest('hex'); }

export class SqliteStore {
  private connection: Database.Database | undefined;
  private pending: Promise<string> | undefined;
  private readonly statements = new Map<string, Database.Statement>();
  constructor(readonly path: string, readonly backupDirectory: string, readonly backupKeep = 4) {}

  async backupBeforeMigration(): Promise<string | undefined> {
    if (this.path === ':memory:' || !existsSync(this.path)) return undefined;
    const db = new Database(this.path, { readonly: true, fileMustExist: true });
    let current = false;
    try {
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get()) {
        const rows = db.prepare('SELECT version, checksum FROM schema_migrations ORDER BY version').all() as Array<{ version: number; checksum: string }>;
        current = rows.length === migrations.length && migrations.every(m => rows.some(row => row.version === m.version && row.checksum === checksum(m.sql)));
      }
    } finally { db.close(); }
    return current ? undefined : backupExisting(this.path, this.backupDirectory, this.backupKeep, true);
  }

  get db(): Database.Database {
    if (!this.connection) throw new Error(messages.errors.storage.notOpen);
    return this.connection;
  }

  prepare(sql: string): Database.Statement {
    const db = this.db;
    let statement = this.statements.get(sql);
    if (!statement) {
      statement = db.prepare(sql);
      if (this.statements.size >= 128) this.statements.delete(this.statements.keys().next().value!);
      this.statements.set(sql, statement);
    }
    return statement;
  }

  open(): void {
    if (this.connection) throw new Error(messages.errors.storage.alreadyOpen);
    if (this.path !== ':memory:') mkdirSync(dirname(resolve(this.path)), { recursive: true });
    const db = new Database(this.path, { timeout: 5000 });
    try {
      db.pragma('journal_mode = WAL');
      db.pragma('foreign_keys = ON');
      db.pragma('synchronous = FULL');
      migrate(db);
      this.connection = db;
    } catch (error) { db.close(); throw error; }
  }

  /** Synchronous callbacks only. Never await network requests inside a transaction. */
  transaction<T>(action: () => T extends PromiseLike<unknown> ? never : T): T {
    return this.db.transaction(() => {
      const result = action();
      if (result && typeof result === 'object' && 'then' in result) throw new Error(messages.errors.storage.asyncTransaction);
      return result;
    }).immediate();
  }

  /** Backs up only when the newest automatic backup is at least `days` old, so restarts do not add backups. */
  async backupIfDue(days: number, now = Date.now()): Promise<string | undefined> {
    if (!days || this.path === ':memory:') return undefined;
    const last = latestBackupAt(this.backupDirectory);
    return last !== null && now - last < days * 86_400_000 ? undefined : this.backup();
  }

  backup(): Promise<string> {
    if (this.pending) return this.pending;
    this.pending = snapshot(this.db, this.backupDirectory, this.backupKeep).finally(() => { this.pending = undefined; });
    return this.pending;
  }

  async close(): Promise<void> {
    // A failed scheduled backup was already reported by its own handler.
    try { await this.pending?.catch(() => {}); } finally { this.statements.clear(); this.connection?.close(); this.connection = undefined; }
  }
}
