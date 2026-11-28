import Database from 'better-sqlite3';
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { messages } from '../messages.js';

export function verifyDatabase(path: string): void {
  // A completed snapshot is a standalone file; don't leave WAL/SHM sidecars behind.
  const db = new Database(path, { fileMustExist: true });
  try {
    db.pragma('journal_mode = DELETE');
    if (db.pragma('integrity_check', { simple: true }) !== 'ok'
      || db.prepare('PRAGMA foreign_key_check').all().length) throw new Error(messages.errors.storage.invalidBackup);
  } finally { db.close(); }
}

const AUTOMATIC = /^louka-\d+-[0-9a-f-]{36}\.sqlite$/u, PRE_MIGRATION = /^louka-pre-\d+-[0-9a-f-]{36}\.sqlite$/u;

/** Only our exact generated names are eligible; operator-named backups stay untouched. Newest first. */
function generated(directory: string, pattern: RegExp): Array<{ path: string; at: number }> {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).filter(entry => entry.isFile() && pattern.test(entry.name))
    .flatMap(entry => {
      try { return [{ path: resolve(directory, entry.name), at: statSync(join(directory, entry.name)).mtimeMs }]; }
      catch (error) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return [];
        throw error;
      }
    })
    .sort((a, b) => b.at - a.at || b.path.localeCompare(a.path));
}

/** Time of the newest automatic backup, or null when there is none. */
export function latestBackupAt(directory: string): number | null {
  return generated(directory, AUTOMATIC)[0]?.at ?? null;
}

/** Keeps the newest `keep` generated backups of one kind; 0 keeps all. */
export function retainBackups(directory: string, keep: number, protectedPath: string, preMigration = false, sourcePath?: string): void {
  if (!keep) return;
  const files = generated(directory, preMigration ? PRE_MIGRATION : AUTOMATIC);
  // The just-verified snapshot is always protected, even under equal mtimes or clock changes.
  const survivors = new Set(files.slice(0, keep).map(file => file.path));
  survivors.add(resolve(protectedPath));
  for (const file of files) {
    if (survivors.has(file.path) || (sourcePath && file.path.toLowerCase() === resolve(sourcePath).toLowerCase())
      || ['-wal', '-shm', '-journal'].some(suffix => existsSync(file.path + suffix))) continue;
    // Resolve and compare the parent implicitly via readdir's basename-only entries; never recurse.
    try { unlinkSync(file.path); }
    catch (error) { if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) throw error; }
  }
}

export async function snapshot(db: Database.Database, directory: string, keep = 4, preMigration = false): Promise<string> {
  mkdirSync(directory, { recursive: true });
  const target = join(directory, `louka-${preMigration ? 'pre-' : ''}${Date.now()}-${randomUUID()}.sqlite`);
  try {
    await db.backup(target);
    verifyDatabase(target);
  } catch (error) {
    if (existsSync(target)) unlinkSync(target);
    throw error;
  }
  retainBackups(directory, keep, target, preMigration, db.name);
  return target;
}

/** No migration or journal-mode changes are performed on the source. */
export async function backupExisting(path: string, directory: string, keep = 4, preMigration = false): Promise<string> {
  const db = new Database(path, { readonly: true, fileMustExist: true });
  try { return await snapshot(db, directory, keep, preMigration); }
  finally { db.close(); }
}
