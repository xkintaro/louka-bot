import { messages } from '../messages.js';
import Database from 'better-sqlite3';
import { openSync, closeSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';

/** Restores to a NEW file only. Never replaces an active database or its WAL. */
export async function restoreBackup(source: string, target: string): Promise<void> {
  if (resolve(source) === resolve(target)) throw new Error(messages.errors.storage.sameRestorePath);
  const db = new Database(source, { readonly: true, fileMustExist: true });
  let reserved = false;
  try {
    if (db.pragma('integrity_check', { simple: true }) !== 'ok'
      || db.prepare('PRAGMA foreign_key_check').all().length) throw new Error(messages.errors.storage.invalidBackup);
    db.prepare('SELECT user_id FROM users LIMIT 1').all();
    db.prepare('SELECT version, checksum FROM schema_migrations').all();
    closeSync(openSync(target, 'wx'));
    reserved = true;
    await db.backup(target);
    const restored = new Database(target, { readonly: true, fileMustExist: true });
    try {
      if (restored.pragma('integrity_check', { simple: true }) !== 'ok'
        || restored.prepare('PRAGMA foreign_key_check').all().length) throw new Error(messages.errors.storage.restoreFailed);
    } finally { restored.close(); }
  } catch (error) {
    if (reserved) unlinkSync(target);
    throw error;
  } finally { db.close(); }
}
