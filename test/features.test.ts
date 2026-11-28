import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { Client, Events, GatewayIntentBits } from 'discord.js';
import { DEFAULT_FEATURES, FEATURES, featureVariable, readConfig, readFeatures, type Feature } from '../src/config.js';
import { createModules } from '../src/modules/index.js';
import { createApp } from '../src/app.js';
import { Registry } from '../src/core/registry.js';
import { createLogger } from '../src/core/logger.js';
import { SqliteStore } from '../src/storage/database.js';

const commands = (features: Iterable<Feature>) => {
  const registry = new Registry();
  for (const module of createModules(new SqliteStore(':memory:', '.'), new Set(features))) module.register(registry);
  registry.seal();
  return [...registry.commands.keys()].sort();
};

test('every command has its own switch; fun commands are on and the rest off by default', () => {
  assert.deepEqual([...readFeatures({})].sort(), [...DEFAULT_FEATURES].sort());
  assert.deepEqual([...DEFAULT_FEATURES].sort(), ['counting', 'profile', 'ship', 'wordchain']);
  const env = { FEATURE_SHIP: 'off', FEATURE_LOGS: 'ON', FEATURE_WARN: 'true', FEATURE_PING: '0', FEATURE_BAN: ' 1 ' };
  const features = readFeatures(env);
  assert.equal(features.has('ship'), false); assert.equal(features.has('ping'), false);
  for (const feature of ['logs', 'warn', 'ban'] as const) assert.ok(features.has(feature));
  assert.throws(() => readFeatures({ FEATURE_SHIP: 'yes' }), /FEATURE_SHIP on veya off olmalı/);
  assert.equal(featureVariable('wordchain'), 'FEATURE_WORDCHAIN');
  const config = readConfig({ DISCORD_TOKEN: 'x', DISCORD_GUILD_ID: '123456789012345678' });
  assert.equal(config.commandSync, true);
  assert.equal(readConfig({ DISCORD_TOKEN: 'x', DISCORD_GUILD_ID: '123456789012345678', COMMAND_SYNC: 'off' }).commandSync, false);
  assert.throws(() => readConfig({ DISCORD_TOKEN: 'x', DISCORD_GUILD_ID: '123456789012345678', COMMAND_SYNC: 'maybe' }), /COMMAND_SYNC/);
});

test('each switch registers exactly its own command and nothing else', () => {
  assert.deepEqual(commands(FEATURES), [...FEATURES].sort());
  for (const feature of FEATURES) assert.deepEqual(commands([feature]), [feature], feature);
  assert.deepEqual(commands([]), []);
  assert.deepEqual(commands(['warn', 'history', 'clear']), ['clear', 'history', 'warn']);
});

test('the fun-only setup asks for no member, moderation, invite or voice intents', () => {
  const intents = new Set(createModules(new SqliteStore(':memory:', '.'), DEFAULT_FEATURES).flatMap(module => module.intents ?? []));
  for (const intent of [GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildModeration, GatewayIntentBits.GuildInvites,
    GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.AutoModerationExecution]) assert.equal(intents.has(intent), false);
  assert.ok(intents.has(GatewayIntentBits.MessageContent));
});

test('on ready the server command list is replaced by the enabled commands unless syncing is off', async (t) => {
  t.mock.method(Client.prototype, 'login', async () => 'fake');
  t.mock.method(Client.prototype, 'destroy', async () => {});
  for (const sync of ['on', 'off']) {
    const config = readConfig({ DISCORD_TOKEN: 'fake', DISCORD_GUILD_ID: '123456789012345678', DATABASE_PATH: ':memory:', COMMAND_SYNC: sync,
      FEATURE_PING: 'on', FEATURE_PROFILE: 'off', FEATURE_SHIP: 'off', FEATURE_COUNTING: 'off', FEATURE_WORDCHAIN: 'off' });
    const app = createApp(config, database => createModules(database, config.features), createLogger([], { log() {} }));
    const calls: Array<[string[], string]> = [];
    await app.start();
    app.client.emit(Events.ClientReady, { user: { id: '1' }, application: { commands: {
      async set(body: Array<{ name: string }>, guildId: string) { calls.push([body.map(item => item.name), guildId]); } } } } as never);
    await setImmediate();
    await app.stop();
    assert.deepEqual(calls, sync === 'on' ? [[['ping'], '123456789012345678']] : []);
  }
});
