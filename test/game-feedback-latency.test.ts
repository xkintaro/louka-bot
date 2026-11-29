import test from 'node:test';
import { plainMessage } from './plain-message.js';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { Client, Events, type Message } from 'discord.js';
import { SqliteStore } from '../src/storage/database.js';
import { Registry } from '../src/core/registry.js';
import { TaskGroup } from '../src/core/tasks.js';
import { createLogger } from '../src/core/logger.js';
import { createCountingModule } from '../src/modules/counting/index.js';
import { createWordChainModule } from '../src/modules/word-chain/index.js';
import { CountingService } from '../src/modules/counting/service.js';
import { WordChainService } from '../src/modules/word-chain/service.js';

for (const kind of ['counting', 'word-chain'] as const) {
  test(`${kind} rejection text arrives while its reaction is still pending`, async t => {
    const store = new SqliteStore(':memory:', '.'); store.open();
    const channelId = '333333333333333333';
    const module = kind === 'counting' ? createCountingModule(store) : createWordChainModule(store);
    if (kind === 'counting') new CountingService(store).setChannel(channelId);
    else new WordChainService(store).setChannel(channelId);
    const registry = new Registry(), logger = createLogger([], { log() {} });
    const client = new Client({ intents: [] }), tasks = new TaskGroup(logger), abort = new AbortController();
    module.register(registry);
    const context = { client, guildId: 'guild', logger, signal: abort.signal };
    const detach = registry.bind(context, tasks);
    let release!: () => void;
    const reaction = new Promise<void>(resolve => { release = resolve; });
    let reacting = false, reactionFinished = false, sent = 0;
    t.after(async () => {
      detach(); release(); await tasks.drain();
      await module.stop?.(); await store.close();
    });
    const message = { ...plainMessage, id: '123', channelId, guildId: 'guild', author: { id: 'user', bot: false },
      webhookId: null, system: false, content: kind === 'counting' ? '9' : '123',
      async react() { reacting = true; await reaction; reactionFinished = true; },
      async reply() { ++sent; return { async delete() {} }; },
    } as unknown as Message<true>;
    client.emit(Events.MessageCreate, message);
    await setImmediate();
    assert.equal(reacting, true);
    assert.equal(reactionFinished, false);
    assert.equal(sent, 1);
    release(); await tasks.drain();
    assert.equal(reactionFinished, true);
  });
}
