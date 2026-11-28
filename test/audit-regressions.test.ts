import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { Client, Collection, Events, type ChatInputCommandInteraction, type ClientEvents, type ButtonInteraction } from 'discord.js';
import type { ExecutionContext, CommandExecution } from '../src/core/contracts.js';
import { createApp } from '../src/app.js';
import { readConfig } from '../src/config.js';
import { Registry } from '../src/core/registry.js';
import { TaskGroup } from '../src/core/tasks.js';
import { createRouter } from '../src/core/router.js';
import { createLogger } from '../src/core/logger.js';
import { SqliteStore } from '../src/storage/database.js';
import { ResetConfirmations } from '../src/modules/reset-confirmations.js';
import { createModerationModule } from '../src/modules/moderation/index.js';
import { createLoggingModule } from '../src/modules/logging/index.js';
import { LoggingSettings } from '../src/modules/logging/settings.js';
import { AuditLogService } from '../src/modules/logging/service.js';
import { createCountingModule } from '../src/modules/counting/index.js';
import { createWordChainModule } from '../src/modules/word-chain/index.js';

const guildId = '111111111111111111', userId = '222222222222222222';
const channelId = '333333333333333333';
const logger = createLogger([], { log() {} });
function context(): ExecutionContext {
  return { client: new Client({ intents: [] }), guildId, logger, signal: new AbortController().signal };
}
function gate() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}
function slash(commandName: string, extra: Record<string, unknown> = {}) {
  const replies: unknown[] = [];
  const raw = {
    id: '444444444444444444', guildId, channelId, commandName, user: { id: userId },
    deferred: false, replied: false, memberPermissions: { has: () => true }, appPermissions: { has: () => true },
    isChatInputCommand: () => true, isAutocomplete: () => false, isButton: () => false,
    options: { data: [], getSubcommand: () => 'reset' },
    async deferReply() { raw.deferred = true; },
    async editReply(data: unknown) { replies.push(data); }, async followUp(data: unknown) { replies.push(data); },
    ...extra,
  };
  return { raw: raw as unknown as ChatInputCommandInteraction, replies };
}
function bind(registry: Registry, ctx: ExecutionContext) {
  const tasks = new TaskGroup(logger), detach = registry.bind(ctx, tasks);
  return { tasks, detach };
}
function button(customId: string, extra: Record<string, unknown> = {}) {
  return { id: '555555555555555555', guildId, customId, user: { id: userId },
    memberPermissions: { has: () => true }, isButton: () => true,
    async deferUpdate() {}, async editReply() {}, async reply() {}, ...extra } as unknown as ButtonInteraction;
}
function confirmId(replies: unknown[]): string {
  const prompt = replies.at(-1) as { components: Array<{ toJSON(): { components: Array<{ custom_id: string }> } }> };
  return prompt.components[0]!.toJSON().components[0]!.custom_id;
}

test('A01: completed clear preserves its summary when result reply fails', async () => {
  const registry = new Registry(), ctx = context(), observed: CommandExecution[] = [];
  let physicallyDeleted = 0;
  createModerationModule().register(registry);
  const f = slash('clear', {
    options: { data: [], getInteger: () => 1 },
    channel: { id: channelId, guildId, isTextBased: () => true, isDMBased: () => false,
      messages: { async fetch() { return new Collection([['666666666666666666', {
        id: '666666666666666666', pinned: false, createdTimestamp: Date.now(),
      }]]); }, async delete() { physicallyDeleted++; } }, async bulkDelete() {} },
    async editReply() { throw new Error('synthetic response failure'); },
  });
  await createRouter(registry.commands, ctx, [(_, execution) => { observed.push(execution); }])(f.raw);
  assert.equal(physicallyDeleted, 1);
  assert.equal(observed[0]!.outcome, 'completed');
  assert.ok(observed[0]!.summary);
});

test('A02: new owner prompt supersedes an already consumed old reset', async () => {
  const resets = new ResetConfirmations('probe'), registry = new Registry(), ctx = context();
  resets.register(registry);
  const binding = bind(registry, ctx), blocked = gate(), f = slash('probe');
  let oldRuns = 0, newRuns = 0;
  try {
    await resets.ask(f.raw, ctx, 'Synthetic old prompt', () => { oldRuns++; return 'Old'; });
    const oldId = confirmId(f.replies);
    ctx.client.emit(Events.InteractionCreate, button(oldId, { async deferUpdate() { await blocked.promise; } }));
    await setImmediate();
    await resets.ask(f.raw, ctx, 'Synthetic new prompt', () => { newRuns++; return 'New'; });
    const newId = confirmId(f.replies);
    blocked.release(); await binding.tasks.drain();
    ctx.client.emit(Events.InteractionCreate, button(newId)); await binding.tasks.drain();
    assert.equal(oldRuns, 0);
    assert.equal(newRuns, 1);
  } finally { binding.detach(); await resets.stop(); }
});

test('A03: logs reset prevents an earlier setup from writing its channel', async t => {
  const store = new SqliteStore(':memory:', '.'); store.open();
  const settings = new LoggingSettings(store), audit = new AuditLogService(settings), registry = new Registry();
  const module = createLoggingModule(audit), ctx = context(), blocked = gate();
  settings.setChannel(channelId); module.register(registry);
  const binding = bind(registry, ctx);
  const target = { id: channelId, type: 0, guildId, guild: { members: { async fetchMe() { return {}; } } },
    permissionsFor: () => ({ has: () => true }), async send() {} };
  let calls = 0;
  t.mock.method(ctx.client.channels, 'fetch', async () => { if (++calls === 1) await blocked.promise; return target as never; });
  const setup = slash('logs', { options: { data: [], getSubcommand: () => 'setup', getChannel: () => ({ id: channelId }) } });
  const reset = slash('logs');
  try {
    const pendingSetup = assert.rejects(registry.commands.get('logs')!.execute(setup.raw, ctx), /iptal/);
    await setImmediate();
    await registry.commands.get('logs')!.execute(reset.raw, ctx);
    ctx.client.emit(Events.InteractionCreate, button(confirmId(reset.replies)));
    await binding.tasks.drain();
    assert.equal(settings.channel(), null);
    blocked.release(); await pendingSetup;
    assert.equal(settings.channel(), null);
  } finally { binding.detach(); await module.stop?.(); await store.close(); }
});

test('A04: stop interrupts pending login before resource cleanup', async t => {
  const blocked = gate(), entered = gate(); let destroyed = false, stopped = false;
  t.mock.method(Client.prototype, 'login', async () => { entered.release(); await blocked.promise; return 'synthetic'; });
  t.mock.method(Client.prototype, 'destroy', async () => { destroyed = true; });
  const app = createApp(readConfig({ DISCORD_TOKEN: 'synthetic', DISCORD_GUILD_ID: guildId, DATABASE_PATH: ':memory:' }), [], logger);
  const starting = assert.rejects(app.start()); await entered.promise;
  const stopping = app.stop().then(() => { stopped = true; });
  await setImmediate();
  assert.equal(destroyed, true);
  await stopping; assert.equal(stopped, true);
  blocked.release(); await starting; await stopping;
  assert.equal(destroyed, true);
});

test('A05: explicit uncached attachment update records known new metadata', async t => {
  const store = new SqliteStore(':memory:', '.'); store.open();
  const settings = new LoggingSettings(store), audit = new AuditLogService(settings), registry = new Registry();
  const module = createLoggingModule(audit), ctx = context(); let delivered = 0;
  const descriptions: string[] = [];
  settings.setChannel(channelId); module.register(registry); const binding = bind(registry, ctx);
  t.mock.method(ctx.client.channels, 'fetch', async () => { delivered++; return { type: 0, guildId, guild: { members: { async fetchMe() { return {}; } } }, permissionsFor: () => ({ has: () => true }), async send(payload: { embeds: Array<{ toJSON(): { description?: string } }> }) { descriptions.push(payload.embeds[0]!.toJSON().description ?? ''); } } as never; });
  const base = { id: '666666666666666666', guildId, channelId, author: { id: userId, bot: false },
    content: null, partial: true, attachments: new Collection() };
  const after = { ...base, attachments: new Collection([['file', { id: 'file', name: 'synthetic.txt', size: 1,
    url: 'https://cdn.discordapp.com/attachments/333333333333333333/666666666666666666/synthetic.txt' }]]) };
  try {
    ctx.client.emit(Events.Raw, { t: 'MESSAGE_UPDATE', d: { id: after.id, guild_id: guildId, attachments: [{ id: 'file' }] } }, 0);
    ctx.client.emit(Events.MessageUpdate, base as unknown as ClientEvents[Events.MessageUpdate][0], after as unknown as ClientEvents[Events.MessageUpdate][1]);
    await binding.tasks.drain(); await audit.flush();
    assert.equal(delivered, 1); assert.equal(audit.status().pending, 0);
    assert.match(descriptions[0]!, /Erişilemiyor → 1/); assert.match(descriptions[0]!, /synthetic/);
    ctx.client.emit(Events.Raw, { t: 'MESSAGE_UPDATE', d: { id: after.id, guild_id: guildId, embeds: [] } }, 0);
    ctx.client.emit(Events.MessageUpdate, after as unknown as ClientEvents[Events.MessageUpdate][0], after as unknown as ClientEvents[Events.MessageUpdate][1]);
    await binding.tasks.drain(); assert.equal(delivered, 1);
  } finally { binding.detach(); await module.stop?.(); await store.close(); }
});

for (const kind of ['counting', 'wordchain', 'logs'] as const) {
  test(`${kind} setup cannot overwrite a later setup when channel fetches finish out of order`, async t => {
    const store = new SqliteStore(':memory:', '.'); store.open();
    const registry = new Registry(), ctx = context(), blocked = gate();
    const module = kind === 'counting' ? createCountingModule(store) : kind === 'wordchain' ? createWordChainModule(store)
      : createLoggingModule(new AuditLogService(new LoggingSettings(store)));
    module.register(registry);
    const next = '777777777777777777';
    t.mock.method(ctx.client.channels, 'fetch', async (id: string) => {
      if (id === channelId) await blocked.promise;
      return { id, type: 0, guildId, guild: { members: { async fetchMe() { return {}; } } }, permissionsFor: () => ({ has: () => true }) } as never;
    });
    const setup = (id: string) => slash(kind, { options: { getSubcommand: () => 'setup', getChannel: () => ({ id }) } }).raw;
    const command = registry.commands.get(kind)!;
    try {
      const old = assert.rejects(command.execute(setup(channelId), ctx), /iptal/);
      await command.execute(setup(next), ctx);
      blocked.release(); await old;
      const table = kind === 'counting' ? 'counting_game' : kind === 'wordchain' ? 'word_chain_game' : 'logging_settings';
      assert.equal((store.prepare(`SELECT channel_id FROM ${table} WHERE id = 1`).get() as { channel_id: string }).channel_id, next);
    } finally { await module.stop?.(); await store.close(); }
  });
}

test('late login completion after stop is destroyed and does not restart modules', async t => {
  const blocked = gate(), entered = gate(); let destroyed = 0, starts = 0, stops = 0;
  t.mock.method(Client.prototype, 'login', async () => { entered.release(); await blocked.promise; return 'synthetic'; });
  t.mock.method(Client.prototype, 'destroy', async () => { ++destroyed; });
  const app = createApp(readConfig({ DISCORD_TOKEN: 'synthetic', DISCORD_GUILD_ID: guildId, DATABASE_PATH: ':memory:' }), [{
    id: 'test', register() {}, async start() { ++starts; }, async stop() { ++stops; },
  }], logger);
  const starting = assert.rejects(app.start()); await entered.promise;
  await app.stop(); await starting; assert.equal(stops, 1);
  blocked.release(); await setImmediate(); await app.stop();
  assert.equal(destroyed, 2); assert.equal(starts, 1); assert.equal(stops, 1);
});

test('failed early client destruction does not skip module and database cleanup', async t => {
  const entered = gate(); let stopped = false;
  t.mock.method(Client.prototype, 'login', async () => { entered.release(); return new Promise<string>(() => {}); });
  t.mock.method(Client.prototype, 'destroy', async () => { throw new Error('synthetic destroy failure'); });
  const app = createApp(readConfig({ DISCORD_TOKEN: 'synthetic', DISCORD_GUILD_ID: guildId, DATABASE_PATH: ':memory:' }), [{
    id: 'test', register() {}, async stop() { stopped = true; },
  }], logger);
  const starting = assert.rejects(app.start()); await entered.promise;
  await assert.rejects(app.stop(), /destroy failure/); await starting;
  assert.equal(stopped, true); assert.throws(() => app.database.db, /açık değil/);
});
