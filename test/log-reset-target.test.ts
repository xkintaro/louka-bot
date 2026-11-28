import test from 'node:test';
import assert from 'node:assert/strict';
import { Client, type ChatInputCommandInteraction } from 'discord.js';
import { Registry } from '../src/core/registry.js';
import { createLogger } from '../src/core/logger.js';
import { SqliteStore } from '../src/storage/database.js';
import { LoggingSettings } from '../src/modules/logging/settings.js';
import { AuditLogService } from '../src/modules/logging/service.js';
import { createLoggingModule } from '../src/modules/logging/index.js';
import { bindResetButtons } from './reset-helpers.js';

test('a confirmed logs reset uses its actual old target once and a later empty reset sends nothing', async t => {
  const store = new SqliteStore(':memory:', '.');
  store.open();
  const settings = new LoggingSettings(store);
  const audit = new AuditLogService(settings);
  const module = createLoggingModule(audit);
  const registry = new Registry();
  module.register(registry);
  const client = new Client({ intents: [] });
  const context = { client, guildId: 'guild', signal: new AbortController().signal,
    logger: createLogger([], { log() {} }) };
  const destination = '333333333333333333';
  const deliveries: string[] = [];
  t.mock.method(client.channels, 'fetch', async (id: string) => ({ id, type: 0, guildId: 'guild',
    guild: { members: { async fetchMe() { return {}; } } }, permissionsFor: () => ({ has: () => true }),
    async send() { deliveries.push(id); },
  }) as never);
  const replies: unknown[] = [];
  const owner = '111111111111111111';
  const buttons = bindResetButtons(registry, context, replies, owner);
  t.after(async () => { buttons.detach(); await module.stop?.(); await store.close(); });
  const interaction = { id: '222222222222222222', guildId: 'guild', channelId: destination,
    commandName: 'logs', user: { id: owner }, options: { getSubcommand: () => 'reset' },
    async editReply(payload: unknown) { replies.push(payload); },
  } as unknown as ChatInputCommandInteraction;
  const command = registry.commands.get('logs')!;

  settings.setChannel(destination);
  await command.execute(interaction, context);
  await buttons.click('confirm');
  await audit.flush();
  assert.deepEqual(deliveries, [destination]);
  assert.equal(settings.channel(), null);

  const destinationRevision = settings.destinationRevision;
  await command.execute(interaction, context);
  await buttons.click('confirm');
  await audit.flush();
  assert.deepEqual(deliveries, [destination]);
  assert.equal(settings.channel(), null);
  assert.equal(settings.destinationRevision, destinationRevision);
  assert.equal((replies.at(-1) as { content: string }).content, 'Kayıt kanalı ayarı silindi.');
});
