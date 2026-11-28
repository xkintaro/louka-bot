import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteStore } from '../src/storage/database.js';
import { loadDictionary, normalizeWord } from '../src/modules/word-chain/dictionary.js';
import { nextLetter, WordChainService } from '../src/modules/word-chain/service.js';

test('circumflex-final dictionary words have a playable continuation', async () => {
  const dictionary = loadDictionary();
  const endingU = [...dictionary].find(word => word.endsWith('û'))!;
  assert.ok(endingU);
  for (const [word, following] of [['askerî', 'inek'], [endingU, 'uslu']] as const) {
    const store = new SqliteStore(':memory:', '.'); store.open();
    try {
      const game = new WordChainService(store); game.setChannel('channel');
      assert.deepEqual(game.play({ channelId: 'channel', userId: '111111111111111111', messageId: '100', content: word }), { kind: 'accepted', word });
      assert.equal(game.play({ channelId: 'channel', userId: '222222222222222222', messageId: '101', content: following }).kind, 'accepted');
    } finally { await store.close(); }
  }
});

test('every final dictionary letter has a possible starting letter under the chain aliases', () => {
  const dictionary = loadDictionary();
  const starting = new Set([...dictionary].map(word => nextLetter(word[0]!)));
  for (const word of dictionary) assert.ok(starting.has(nextLetter(word)), word);
  assert.equal(nextLetter('pâ'), 'a');
  assert.equal(nextLetter('askerî'), 'i');
  assert.equal(nextLetter('û'), 'u');
  assert.equal(nextLetter('dağ'), 'g');
  assert.equal(normalizeWord('ASKERÎ'), 'askerî');
  assert.notEqual(normalizeWord('kâr'), normalizeWord('kar'));
});
