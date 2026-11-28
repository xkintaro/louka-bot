import test from 'node:test';
import assert from 'node:assert/strict';
import { Client, MessageFlags, type ChatInputCommandInteraction } from 'discord.js';
import { createUtilityModule } from '../src/modules/utility/index.js';
import { Registry } from '../src/core/registry.js';
import { createRouter } from '../src/core/router.js';
import { createLogger } from '../src/core/logger.js';

function fixture(ping: number) {
  const registry = new Registry(); createUtilityModule().register(registry);
  const client = new Client({ intents: [] });
  Object.defineProperty(client.ws, 'ping', { value: ping });
  const replies: unknown[] = [], defers: unknown[] = [];
  const context = { client, guildId: 'guild', signal: new AbortController().signal, logger: createLogger() };
  const raw = {
    id: 'interaction', guildId: 'guild', commandName: 'ping', deferred: false, replied: false,
    isChatInputCommand: () => true, isAutocomplete: () => false,
    async deferReply(options: unknown) { raw.deferred = true; defers.push(options); },
    async editReply(options: unknown) { replies.push(options); },
  };
  return { registry, context, replies, defers, interaction: raw as unknown as ChatInputCommandInteraction };
}

test('ping is available to everyone and privately reports measured acknowledgement and heartbeat latency', async (t) => {
  const f = fixture(17.6);
  const ticks = [100, 142.6];
  t.mock.method(performance, 'now', () => ticks.shift()!);
  const command = f.registry.commands.get('ping')!;
  assert.equal(command.userPermissions, undefined);
  assert.equal(command.botPermissions, undefined);
  assert.deepEqual(command.data.toJSON().options, []);
  await createRouter(f.registry.commands, f.context)(f.interaction);
  assert.deepEqual(f.defers, [{ flags: MessageFlags.Ephemeral }]);
  assert.deepEqual(f.replies, [{ content: 'Yanıt: **43 ms** • Discord: **18 ms**', allowedMentions: { parse: [] } }]);
});

test('ping does not display invalid or unmeasured heartbeat values', async () => {
  for (const ping of [-1, NaN, Infinity]) {
    const f = fixture(ping);
    await f.registry.commands.get('ping')!.execute(f.interaction, f.context);
    assert.match(JSON.stringify(f.replies), /Discord: \*\*Ölçülmedi\*\*/);
    assert.doesNotMatch(JSON.stringify(f.replies), /NaN|Infinity|-1 ms/);
  }
});
