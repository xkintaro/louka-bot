import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteStore } from '../src/storage/database.js';
import { CountingService } from '../src/modules/counting/service.js';
import { WordChainService } from '../src/modules/word-chain/service.js';
import { GameStatsService } from '../src/modules/game-stats.js';

const a = '111111111111111111', b = '222222222222222222';
const variants = [
  { table: 'counting_game', ledger: 'counting_moves', field: 'last_number', first: '1', second: '2', third: '3',
    create: (store: SqliteStore) => new CountingService(store),
    invalid: ['0', '', 'not a number'] },
  { table: 'word_chain_game', ledger: 'word_chain_moves', field: 'last_word', first: 'elma', second: 'armut', third: 'tarla',
    create: (store: SqliteStore) => new WordChainService(store, word => ['elma', 'armut', 'tarla'].includes(word)),
    invalid: ['', 'uydurma', 'elma'] },
] as const;

for (const variant of variants) {
  test(`${variant.table}: rejected replay and delayed older moves cannot change a prior decision`, async t => {
    const store = new SqliteStore(':memory:', '.'); store.open(); t.after(() => store.close());
    const game = variant.create(store); game.setChannel('channel');
    const play = (content: string, userId: string, messageId: string, channelId = 'channel') => game.play({ content, userId, messageId, channelId });
    assert.equal(play(variant.first, a, '100').kind, 'accepted');
    const rejected = { content: variant.third, userId: a, messageId: '105', channelId: 'channel' };
    assert.equal(game.play(rejected).kind, 'rejected');
    assert.equal(play(variant.second, b, '101').kind, 'ignored');
    assert.equal(game.play(rejected).kind, 'ignored');
    assert.equal(play(variant.second, b, '106').kind, 'accepted');
    assert.equal(game.play(rejected).kind, 'ignored');
    assert.equal(new GameStatsService(store).get(a)[variant.table === 'counting_game' ? 'countingMoves' : 'wordChainMoves'], 1);
    let id = 107;
    for (const content of variant.invalid) {
      const messageId = String(id++);
      assert.equal(play(content, a, messageId).kind, 'rejected');
      assert.equal(play(content, a, messageId).kind, 'ignored');
    }
    // Unrelated channels must never advance the game's decision boundary.
    assert.equal(play(variant.third, a, '999', 'other').kind, 'ignored');
    assert.equal(play(variant.third, a, String(id)).kind, 'accepted');
  });

  test(`${variant.table}: rejected boundary survives reopen and reset preserves the newest seen ID`, async t => {
    const directory = mkdtempSync(join(tmpdir(), 'louka-event-order-'));
    const store = new SqliteStore(join(directory, 'test.sqlite'), join(directory, 'backups'));
    t.after(async () => { await store.close(); rmSync(directory, { recursive: true, force: true }); });
    store.open(); const game = variant.create(store); game.setChannel('channel');
    const play = (content: string, userId: string, messageId: string) => game.play({ content, userId, messageId, channelId: 'channel' });
    assert.equal(play(variant.first, a, '100').kind, 'accepted');
    assert.equal(play(variant.third, a, '300').kind, 'rejected');
    await store.close(); store.open();
    assert.equal(play(variant.third, a, '300').kind, 'ignored');
    assert.equal(play(variant.second, b, '200').kind, 'ignored');
    game.reset('250');
    assert.equal(game.state().last_message_id, '300');
    assert.equal(play(variant.first, b, '299').kind, 'ignored');
    assert.equal(play(variant.first, b, '300').kind, 'ignored');
    assert.equal(play(variant.first, b, '301').kind, 'accepted');
    // A newer reset button extends the boundary even without intervening moves.
    game.reset('400');
    assert.equal(play(variant.first, a, '399').kind, 'ignored');
    assert.equal(play(variant.first, a, '401').kind, 'accepted');
    assert.equal((store.prepare(`SELECT COUNT(*) AS n FROM ${variant.ledger}`).get() as { n: number }).n, 1);
  });

  test(`${variant.table}: failed move and reset roll back their decision boundary`, async t => {
    const store = new SqliteStore(':memory:', '.'); store.open(); t.after(() => store.close());
    const game = variant.create(store); game.setChannel('channel');
    const move = { channelId: 'channel', userId: a, messageId: '100', content: variant.first };
    store.db.exec(`CREATE TRIGGER fail_move BEFORE UPDATE OF ${variant.field} ON ${variant.table} BEGIN SELECT RAISE(ABORT, 'failure'); END`);
    assert.throws(() => game.play(move));
    assert.equal((store.prepare(`SELECT last_seen_message_id FROM ${variant.table}`).get() as { last_seen_message_id: string | null }).last_seen_message_id, null);
    assert.equal((store.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n, 0);
    store.db.exec('DROP TRIGGER fail_move');
    assert.equal(game.play(move).kind, 'accepted');
    store.db.exec(`CREATE TRIGGER fail_reset BEFORE UPDATE OF ${variant.field} ON ${variant.table} BEGIN SELECT RAISE(ABORT, 'failure'); END`);
    assert.throws(() => game.reset('200'));
    assert.equal((store.prepare(`SELECT last_seen_message_id FROM ${variant.table}`).get() as { last_seen_message_id: string }).last_seen_message_id, '100');
    assert.equal((store.prepare(`SELECT COUNT(*) AS n FROM ${variant.ledger}`).get() as { n: number }).n, 1);
    store.db.exec('DROP TRIGGER fail_reset');
    assert.equal(game.play({ ...move, userId: b, messageId: '101', content: variant.second }).kind, 'accepted');
  });
}
