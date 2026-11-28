import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { SqliteStore, migrate, migrations } from '../src/storage/database.js';
import { restoreBackup } from '../src/storage/restore.js';

test('migrations are repeatable, enforce user identity and preserve rows on reopen', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'louka-db-'));
  const store = new SqliteStore(join(directory, 'db.sqlite'), join(directory, 'backups'));
  t.after(async () => { await store.close(); rmSync(directory, { recursive: true, force: true }); });
  store.open();
  store.db.prepare('INSERT INTO users (user_id) VALUES (?)').run('123456789012345678');
  assert.throws(() => store.db.prepare('INSERT INTO users (user_id) VALUES (?)').run('bad'));
  assert.throws(() => store.db.prepare('INSERT INTO users (user_id) VALUES (?)').run('123456789012345678'));
  await store.close();
  store.open();
  assert.equal(store.db.pragma('journal_mode', { simple: true }), 'wal');
  assert.equal(store.db.pragma('foreign_keys', { simple: true }), 1);
  assert.equal(store.db.prepare('SELECT * FROM users').all().length, 1);
  assert.equal(store.db.prepare('SELECT * FROM schema_migrations').all().length, migrations.length);
});

test('transaction rolls back all changes on failure and supports nested savepoints', async (t) => {
  const store = new SqliteStore(':memory:', '.');
  store.open();
  t.after(() => store.close());
  assert.throws(() => store.transaction(() => {
    store.db.prepare('INSERT INTO users (user_id) VALUES (?)').run('123456789012345678');
    throw new Error('abort');
  }));
  assert.equal(store.db.prepare('SELECT * FROM users').all().length, 0);
  store.transaction(() => store.transaction(() => store.db.prepare('INSERT INTO users (user_id) VALUES (?)').run('123456789012345678')));
  assert.equal(store.db.prepare('SELECT * FROM users').all().length, 1);
});

test('migration mismatch fails closed', () => {
  const db = new Database(':memory:');
  try {
    migrate(db);
    db.prepare('UPDATE schema_migrations SET checksum = ?').run('changed');
    assert.throws(() => migrate(db), /migration/);
    db.prepare('UPDATE schema_migrations SET version = 999 WHERE version = 1').run();
    assert.throws(() => migrate(db), /migration/);
  } finally { db.close(); }
});

test('online backup includes WAL writes; restore preserves snapshot and refuses overwrite', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'louka-backup-'));
  const store = new SqliteStore(join(directory, 'source.sqlite'), join(directory, 'backups'));
  store.open();
  t.after(async () => { await store.close(); rmSync(directory, { recursive: true, force: true }); });
  store.db.prepare('INSERT INTO users (user_id) VALUES (?)').run('123456789012345678');
  const backup = await store.backup();
  store.db.prepare('DELETE FROM users').run();
  const target = join(directory, 'restored.sqlite');
  await restoreBackup(backup, target);
  const restored = new Database(target, { readonly: true });
  try { assert.equal(restored.prepare('SELECT * FROM users').all().length, 1); }
  finally { restored.close(); }
  await assert.rejects(restoreBackup(backup, target));
  await assert.rejects(restoreBackup(backup, backup));
  const invalid = join(directory, 'invalid.sqlite');
  writeFileSync(invalid, 'not a database');
  await assert.rejects(restoreBackup(invalid, join(directory, 'bad-target.sqlite')));
});
