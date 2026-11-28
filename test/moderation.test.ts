import test from 'node:test';
import assert from 'node:assert/strict';
import { Client, Collection, PermissionFlagsBits, type ChatInputCommandInteraction, type Message } from 'discord.js';
import { createModerationModule } from '../src/modules/moderation/index.js';
import { Registry } from '../src/core/registry.js';
import { createRouter } from '../src/core/router.js';
import { createLogger } from '../src/core/logger.js';
import type { ExecutionContext } from '../src/core/contracts.js';

function fixture(count = 3) {
  const registry = new Registry();
  createModerationModule().register(registry);
  const command = registry.commands.get('clear')!;
  const messages = new Collection<string, Message<true>>();
  const deleted: string[][] = [];
  const responses: string[] = [];
  const logs: string[] = [];
  const controller = new AbortController();
  const context: ExecutionContext = {
    client: new Client({ intents: [] }), guildId: 'guild', signal: controller.signal,
    logger: createLogger([], { log: (line: string) => { logs.push(line); } }),
  };
  let fetchOptions: unknown;
  const channel = {
    id: 'channel', guildId: 'guild', isTextBased: () => true, isDMBased: () => false,
    messages: {
      async fetch(options: unknown) { fetchOptions = options; return messages; },
      async delete(id: string) { deleted.push([id]); },
    },
    async bulkDelete(selected: Collection<string, Message<true>>, filterOld: boolean) {
      assert.equal(filterOld, true);
      deleted.push([...selected.keys()]);
      return selected;
    },
  };
  const raw = {
    id: 'interaction', guildId: 'guild', channel, user: { id: 'moderator' },
    options: { getInteger: () => count },
    async editReply({ content }: { content: string }) { responses.push(content); },
  };
  const interaction = raw as unknown as ChatInputCommandInteraction;
  function add(id: string, pinned = false, age = 0) {
    messages.set(id, { id, pinned, createdTimestamp: Date.now() - age } as Message<true>);
  }
  return { registry, command, context, interaction, raw, channel, add, deleted, responses, logs, controller, fetchOptions: () => fetchOptions };
}

test('clear schema requires a bounded count and message management permission', () => {
  const f = fixture();
  const schema = f.command.data.toJSON();
  assert.equal(schema.default_member_permissions, PermissionFlagsBits.ManageMessages.toString());
  assert.deepEqual(schema.options?.map((o) => ({ name: o.name, ...('min_value' in o ? { min: o.min_value, max: o.max_value } : {}), required: 'required' in o && o.required })),
    [{ name: 'count', min: 1, max: 100, required: true }]);
  assert.equal(f.command.defer, 'ephemeral');
});

test('clear preserves pins and old messages and reports the deletion result', async () => {
  const f = fixture(5);
  f.add('new1'); f.add('pin', true); f.add('old', false, 14 * 86400000); f.add('new2');
  await f.command.execute(f.interaction, f.context);
  assert.deepEqual(f.deleted, [['new1', 'new2']]);
  assert.deepEqual(f.fetchOptions(), { limit: 5, before: 'interaction', cache: false });
  assert.match(f.responses[0]!, /2 mesaj silindi.*1 sabitlenmiş.*1 eski mesaj atlandı/);
  assert.match(f.logs.join(''), /moderator/);
});

test('clear deletes a single uncached message and handles empty selections', async () => {
  const single = fixture(1);
  single.add('one');
  await single.command.execute(single.interaction, single.context);
  assert.deepEqual(single.deleted, [['one']]);
  assert.equal(single.responses[0], '1 mesaj silindi.');
  for (const pin of [false, true]) {
    const f = fixture();
    if (pin) f.add('pin', true);
    await f.command.execute(f.interaction, f.context);
    assert.deepEqual(f.deleted, []);
    assert.match(f.responses[0]!, /^0 mesaj silindi/);
  }
});

test('clear rejects invalid input, unsupported channels and shutdown before deleting', async () => {
  for (const count of [0, 101, 1.5]) {
    const f = fixture(count);
    await assert.rejects(f.command.execute(f.interaction, f.context), /1-100/);
    assert.equal(f.fetchOptions(), undefined);
  }
  const f = fixture();
  f.channel.guildId = 'other';
  await assert.rejects(f.command.execute(f.interaction, f.context), /metin kanalında/);
  f.channel.guildId = 'guild';
  f.add('one'); f.controller.abort();
  await assert.rejects(f.command.execute(f.interaction, f.context));
  assert.deepEqual(f.deleted, []);
});

test('clear releases the channel after failure and does not report success', async () => {
  const f = fixture(); f.add('one');
  const original = f.channel.messages.delete;
  f.channel.messages.delete = async () => { throw new Error('API failure'); };
  await assert.rejects(f.command.execute(f.interaction, f.context), /API failure/);
  assert.deepEqual(f.responses, []);
  f.channel.messages.delete = original;
  await f.command.execute(f.interaction, f.context);
  assert.deepEqual(f.deleted, [['one']]);
});

test('clear rejects concurrent deletion in the same channel', async () => {
  const f = fixture();
  const original = f.channel.messages.fetch;
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  f.channel.messages.fetch = async (options) => { await pending; return original(options); };
  const first = f.command.execute(f.interaction, f.context);
  await assert.rejects(f.command.execute(f.interaction, f.context), /Silme işlemi sürüyor/);
  release(); await first;
});

test('router prevents clear fetches when user or bot permission is missing', async () => {
  for (const userAllowed of [true, false]) {
    const f = fixture();
    const raw = {
      ...f.raw, commandName: 'clear', deferred: false, replied: false,
      isChatInputCommand: () => true, isAutocomplete: () => false,
      memberPermissions: { has: () => userAllowed }, appPermissions: { has: () => !userAllowed },
      async reply() {},
    };
    await createRouter(f.registry.commands, f.context)(raw as unknown as ChatInputCommandInteraction);
    assert.equal(f.fetchOptions(), undefined);
    assert.deepEqual(f.deleted, []);
  }
});
