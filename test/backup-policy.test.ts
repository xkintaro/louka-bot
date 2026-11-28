import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { SqliteStore, migrations } from '../src/storage/database.js';
import { backupExisting, retainBackups } from '../src/storage/backup.js';
import { restoreBackup } from '../src/storage/restore.js';
import { readStorageConfig } from '../src/config.js';
import { CountingService } from '../src/modules/counting/service.js';
import { WordChainService } from '../src/modules/word-chain/service.js';

test('backup and preflight preserve the old schema, then restore/reopen retains user rows', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'louka-preflight-'));
  t.after(() => { assert.ok(directory.startsWith(join(tmpdir(), 'louka-preflight-'))); rmSync(directory, { recursive: true, force: true }); });
  const source = join(directory, 'source.sqlite'), backups = join(directory, 'backups');
  // A database that has not applied the current migrations yet, with data of its own.
  const old = new Database(source);
  old.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, checksum TEXT NOT NULL) STRICT');
  old.exec('CREATE TABLE notes (text TEXT NOT NULL) STRICT');
  old.prepare('INSERT INTO notes VALUES (?)').run('kept');
  old.close();
  const snapshot = await backupExisting(source, backups);
  for (const file of [source, snapshot]) {
    const db = new Database(file, { readonly: true });
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get() as { n: number }).n, 0);
    assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'users'").get(), undefined);
    db.close();
  }
  const store = new SqliteStore(source, backups);
  const before = await store.backupBeforeMigration(); assert.ok(before);
  store.open();
  assert.equal((store.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get() as { n: number }).n, migrations.length);
  assert.equal(await store.backupBeforeMigration(), undefined);
  assert.equal((store.prepare('SELECT COUNT(*) AS n FROM notes').get() as { n: number }).n, 1);
  store.prepare('INSERT INTO users (user_id) VALUES (?)').run('111111111111111111');
  const current = await store.backup();
  await store.close();
  // The pre-migration copy predates the schema: restore refuses a file that is not a Louka database.
  await assert.rejects(restoreBackup(before, join(directory, 'early.sqlite')));
  const restoredPath = join(directory, 'restored.sqlite');
  await restoreBackup(current, restoredPath);
  const restored = new SqliteStore(restoredPath, backups); restored.open();
  try {
    assert.equal((restored.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n, 1);
    assert.equal((restored.prepare('SELECT COUNT(*) AS n FROM notes').get() as { n: number }).n, 1);
  } finally { await restored.close(); }
});

test('automatic backups are taken by age, not by restarts, and keep only the newest N', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'louka-due-'));
  t.after(() => { assert.ok(directory.startsWith(join(tmpdir(), 'louka-due-'))); rmSync(directory, { recursive: true, force: true }); });
  const backups = join(directory, 'backups'), day = 86_400_000;
  const store = new SqliteStore(join(directory, 'source.sqlite'), backups, 2); store.open();
  const automatic = () => readdirSync(backups).filter(name => /^louka-\d+-/u.test(name));
  try {
    assert.ok(await store.backupIfDue(7));
    // Restarts within the interval add nothing.
    for (let i = 0; i < 3; ++i) assert.equal(await store.backupIfDue(7), undefined);
    assert.equal(automatic().length, 1);
    assert.ok(await store.backupIfDue(7, Date.now() + 7 * day));
    assert.ok(await store.backupIfDue(7, Date.now() + 14 * day));
    assert.equal(automatic().length, 2);
    assert.equal(await store.backupIfDue(0, Date.now() + 100 * day), undefined);
  } finally { await store.close(); }
  for (const value of ['-1', '1.5', '366', 'NaN']) assert.throws(() => readStorageConfig({ DATABASE_BACKUP_DAYS: value }), /DATABASE_BACKUP_DAYS/);
  assert.deepEqual([readStorageConfig({}).backupDays, readStorageConfig({}).backupKeep], [7, 4]);
  assert.equal(readStorageConfig({ DATABASE_BACKUP_DAYS: '0' }).backupDays, 0);
});

test('retention keeps verified snapshots and excludes manual and pre-migration names', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'louka-retain-'));
  t.after(() => { assert.ok(directory.startsWith(join(tmpdir(), 'louka-retain-'))); rmSync(directory, { recursive: true, force: true }); });
  const store = new SqliteStore(join(directory, 'source.sqlite'), directory, 2); store.open();
  try {
    writeFileSync(join(directory, 'manual.sqlite'), 'operator');
    writeFileSync(join(directory, 'louka-pre-manual.sqlite'), 'operator');
    for (let i = 0; i < 4; ++i) await store.backup();
    const names = readdirSync(directory);
    assert.equal(names.filter(name => /^louka-\d+-/u.test(name)).length, 2);
    assert.ok(names.includes('manual.sqlite')); assert.ok(names.includes('louka-pre-manual.sqlite'));
  } finally { await store.close(); }
  for (const value of ['-1', '1.5', '10001', 'NaN']) assert.throws(() => readStorageConfig({ DATABASE_BACKUP_KEEP: value }));
  assert.equal(readStorageConfig({ DATABASE_BACKUP_KEEP: '0' }).backupKeep, 0);
});

test('prepared statements follow connection lifetime and unrelated moves do not take write transactions', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'louka-statements-'));
  const store = new SqliteStore(join(directory, 'source.sqlite'), directory);
  t.after(async () => { await store.close(); assert.ok(directory.startsWith(join(tmpdir(), 'louka-statements-'))); rmSync(directory, { recursive: true, force: true }); });
  store.open();
  const sql = 'SELECT COUNT(*) AS n FROM users', first = store.prepare(sql);
  assert.equal(first, store.prepare(sql));
  await store.close(); assert.throws(() => store.prepare(sql), /açık değil/);
  store.open(); const second = store.prepare(sql); assert.notEqual(first, second);
  assert.equal((second.get() as { n: number }).n, 0);
  const counting = new CountingService(store), words = new WordChainService(store, () => true);
  t.mock.method(store, 'transaction', () => { assert.fail('unrelated message must not start a write transaction'); });
  const input = { channelId: 'unrelated', userId: '111111111111111111', messageId: '222222222222222222', content: '1' };
  assert.equal(counting.play(input).kind, 'ignored'); assert.equal(words.play(input).kind, 'ignored');
});

test('late completion of an older backup never removes a newer snapshot under keep=1', t => {
  const directory = mkdtempSync(join(tmpdir(), 'louka-retention-race-'));
  t.after(() => { assert.ok(directory.startsWith(join(tmpdir(), 'louka-retention-race-'))); rmSync(directory, { recursive: true, force: true }); });
  const older = join(directory, 'louka-1-00000000-0000-0000-0000-000000000001.sqlite');
  const newer = join(directory, 'louka-2-00000000-0000-0000-0000-000000000002.sqlite');
  writeFileSync(older, 'older'); writeFileSync(newer, 'newer');
  utimesSync(older, 1, 1); utimesSync(newer, 2, 2);
  retainBackups(directory, 1, older);
  assert.ok(existsSync(older)); assert.ok(existsSync(newer));
  retainBackups(directory, 1, newer);
  assert.equal(existsSync(older), false); assert.ok(existsSync(newer));
});
