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
for (const kind of ['counting', 'wordchain'] as const) {
  test(`${kind} totals count accepted moves once, survive resets/channel changes and reopening`, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'louka-stats-'));
    const store = new SqliteStore(join(dir, 'db.sqlite'), join(dir, 'backups'));
    t.after(async () => { await store.close(); rmSync(dir, { recursive: true, force: true }); });
    store.open();
    const game = kind === 'counting' ? new CountingService(store) : new WordChainService(store);
    const stats = new GameStatsService(store);
    const expected = (total: number) => ({ countingMoves: kind === 'counting' ? total : 0, wordChainMoves: kind === 'wordchain' ? total : 0 });
    assert.deepEqual(stats.get(a), expected(0));
    assert.equal(store.db.prepare('SELECT * FROM users').all().length, 0);
    game.setChannel('channel');
    const move = { channelId: 'channel', userId: a, messageId: '100', content: kind === 'counting' ? '1' : 'elma' };
    assert.equal(game.play(move).kind, 'accepted');
    assert.equal(game.play(move).kind, 'ignored');
    assert.equal(game.play({ ...move, messageId: '99', userId: b }).kind, 'ignored');
    assert.equal(game.play({ ...move, messageId: '101', content: kind === 'counting' ? '2' : 'armut' }).kind, 'rejected');
    assert.equal(game.play({ ...move, userId: b, messageId: '102', content: kind === 'counting' ? '99' : 'kalem' }).kind, 'rejected');
    assert.equal(game.play({ ...move, userId: b, messageId: '103', content: kind === 'counting' ? '2' : 'armut' }).kind, 'accepted');
    assert.deepEqual(stats.get(a), expected(1));
    assert.deepEqual(stats.get(b), expected(1));
    game.reset('200'); game.setChannel('other');
    assert.equal(game.play(move).kind, 'ignored');
    assert.equal(game.play({ ...move, channelId: 'other', messageId: '199' }).kind, 'ignored');
    assert.deepEqual(stats.get(a), expected(1));
    assert.equal(game.play({ ...move, channelId: 'other', messageId: '201' }).kind, 'accepted');
    await store.close(); store.open();
    assert.deepEqual(stats.get(a), expected(2));
    assert.deepEqual(stats.get(b), expected(1));
    assert.equal(game.play({ ...move, channelId: 'other', messageId: '201' }).kind, 'ignored');
    assert.deepEqual(stats.get(a), expected(2));
  });

  test(`${kind} stats failure rolls back user, game and history; update failure preserves existing totals`, async (t) => {
    const store = new SqliteStore(':memory:', '.'); store.open(); t.after(() => store.close());
    const game = kind === 'counting' ? new CountingService(store) : new WordChainService(store);
    const table = kind === 'counting' ? 'counting_moves' : 'word_chain_moves';
    const stats = new GameStatsService(store); game.setChannel('channel');
    const move = { channelId: 'channel', userId: a, messageId: '100', content: kind === 'counting' ? '1' : 'elma' };
    const before = game.state();
    store.db.exec("CREATE TRIGGER fail_stats BEFORE INSERT ON game_stats BEGIN SELECT RAISE(ABORT, 'failure'); END");
    assert.throws(() => game.play(move));
    assert.deepEqual(game.state(), before);
    assert.equal(store.db.prepare('SELECT * FROM users').all().length, 0);
    assert.equal(store.db.prepare(`SELECT * FROM ${table}`).all().length, 0);
    assert.deepEqual(stats.get(a), { countingMoves: 0, wordChainMoves: 0 });
    store.db.exec('DROP TRIGGER fail_stats');
    game.play(move); game.reset('200');
    const afterReset = game.state(), totals = stats.get(a);
    store.db.exec("CREATE TRIGGER fail_stats_update BEFORE UPDATE ON game_stats BEGIN SELECT RAISE(ABORT, 'failure'); END");
    assert.throws(() => game.play({ ...move, messageId: '201' }));
    assert.deepEqual(game.state(), afterReset);
    assert.deepEqual(stats.get(a), totals);
    assert.equal(store.db.prepare(`SELECT * FROM ${table}`).all().length, 0);
  });
}

test('the two games update separate totals in the same user account', async (t) => {
  const store = new SqliteStore(':memory:', '.'); store.open(); t.after(() => store.close());
  const counting = new CountingService(store), words = new WordChainService(store);
  counting.setChannel('counting'); words.setChannel('words');
  counting.play({ channelId: 'counting', userId: a, messageId: '100', content: '1' });
  words.play({ channelId: 'words', userId: a, messageId: '101', content: 'elma' });
  assert.deepEqual(new GameStatsService(store).get(a), { countingMoves: 1, wordChainMoves: 1 });
  assert.equal(store.db.prepare('SELECT * FROM game_stats').all().length, 1);
});
