import test from 'node:test';
import assert from 'node:assert/strict';
import { Client, Events, SlashCommandBuilder, type Interaction, type ChatInputCommandInteraction } from 'discord.js';
import { readConfig, readDeployConfig } from '../src/config.js';
import { createApp } from '../src/app.js';
import { createLogger } from '../src/core/logger.js';
import { ModuleLifecycle, orderModules } from '../src/core/modules.js';
import { Registry } from '../src/core/registry.js';
import { createRouter } from '../src/core/router.js';
import { TaskGroup } from '../src/core/tasks.js';
import { eventAllowed } from '../src/core/scope.js';
import { UserError, type BotModule, type Command, type CommandExecution, type ExecutionContext } from '../src/core/contracts.js';

function fixture() {
  const logs: string[] = [];
  const logger = createLogger(['secret-token'], { log: (line: string) => { logs.push(line); } });
  const client = new Client({ intents: [] });
  const context: ExecutionContext = { client, guildId: '123456789012345678', logger, signal: new AbortController().signal };
  return { logs, logger, context, client };
}
function moduleOf(id: string, dependencies: readonly string[] = []): BotModule {
  return { id, dependencies, register() {} };
}
function commandOf(extra: Partial<Command> = {}): Command {
  return { data: new SlashCommandBuilder().setName('test').setDescription('test'), async execute() {}, ...extra };
}
function interactionOf(overrides: Record<string, unknown> = {}) {
  const responses: unknown[] = [];
  const raw = {
    guildId: '123456789012345678', commandName: 'test', id: 'interaction', deferred: false, replied: false,
    isChatInputCommand: () => true, isAutocomplete: () => false, inGuild: () => true,
    reply: async (data: unknown) => { responses.push(data); },
    editReply: async (data: unknown) => { responses.push(data); },
    followUp: async (data: unknown) => { responses.push(data); },
    deferReply: async () => { raw.deferred = true; },
    ...overrides,
  };
  return { interaction: raw as unknown as Interaction, responses };
}

test('config rejects missing token and invalid shutdown limits', () => {
  assert.throws(() => readConfig({ DISCORD_TOKEN: 'x' }), /DISCORD_GUILD_ID/);
  assert.throws(() => readConfig({}), /DISCORD_TOKEN/);
  assert.throws(() => readConfig({ DISCORD_GUILD_ID: '123456789012345678', DISCORD_TOKEN: 'x', SHUTDOWN_TIMEOUT_MS: 'NaN' }));
  assert.equal(readConfig({ DISCORD_GUILD_ID: '123456789012345678', DISCORD_TOKEN: ' x ' }).token, 'x');
  assert.throws(() => readDeployConfig({ DISCORD_GUILD_ID: '123456789012345678', DISCORD_TOKEN: 'x' }));
  assert.equal(readDeployConfig({ DISCORD_GUILD_ID: '123456789012345678', DISCORD_TOKEN: 'x', DISCORD_APPLICATION_ID: '123456789012345678', COMMAND_SCOPE: 'global' }).guildId, '123456789012345678');
});

test('DM and other guilds cannot execute commands or autocomplete', async () => {
  let calls = 0;
  const command = commandOf({ async execute() { calls++; }, async autocomplete() { calls++; } });
  const route = createRouter(new Map([['test', command]]), fixture().context);
  for (const guildId of [null, '999999999999999999']) {
    await route(interactionOf({ guildId }).interaction);
    await route(interactionOf({ guildId, isChatInputCommand: () => false, isAutocomplete: () => true }).interaction);
  }
  assert.equal(calls, 0);
});

test('guild event filtering fails closed for unknown shapes and DMs', () => {
  const id = '123456789012345678';
  assert.equal(eventAllowed(Events.MessageCreate, [{ guildId: id }], id), true);
  assert.equal(eventAllowed(Events.MessageCreate, [{ guildId: null }], id), false);
  assert.equal(eventAllowed(Events.MessageCreate, [{ guildId: 'other' }], id), false);
  assert.equal(eventAllowed(Events.GuildCreate, [{ id }], id), true);
  assert.equal(eventAllowed(Events.GuildMemberAdd, [{ guild: { id } }], id), true);
  assert.equal(eventAllowed(Events.MessageReactionAdd, [{}], id), false);
});

test('module interaction handlers cannot bypass guild filter', async () => {
  const f = fixture();
  const tasks = new TaskGroup(f.logger);
  const registry = new Registry();
  let calls = 0;
  registry.on(Events.InteractionCreate, () => { calls++; });
  registry.seal();
  const detach = registry.bind(f.context, tasks);
  for (const guildId of [null, 'other', f.context.guildId]) {
    f.client.emit(Events.InteractionCreate, interactionOf({ guildId }).interaction);
  }
  await tasks.drain();
  detach();
  assert.equal(calls, 1);
});
test('module graph sorts dependencies and rejects duplicates, missing nodes and cycles', () => {
  assert.deepEqual(orderModules([moduleOf('b', ['a']), moduleOf('a')]).map((m) => m.id), ['a', 'b']);
  assert.throws(() => orderModules([moduleOf('a'), moduleOf('a')]), /Tekrarlanan/);
  assert.throws(() => orderModules([moduleOf('a', ['b'])]), /Eksik/);
  assert.throws(() => orderModules([moduleOf('a', ['b']), moduleOf('b', ['a'])]), /Döngüsel/);
});
test('partial startup can be rolled back in reverse order', async () => {
  const calls: string[] = [];
  const lifecycle = new ModuleLifecycle([
    { ...moduleOf('a'), async start() { calls.push('a+'); }, async stop() { calls.push('a-'); } },
    { ...moduleOf('b'), async start() { calls.push('b+'); throw new Error('failed'); }, async stop() { calls.push('b-'); } },
  ]);
  await assert.rejects(lifecycle.start(fixture().context));
  await lifecycle.stop();
  await lifecycle.stop();
  assert.deepEqual(calls, ['a+', 'b+', 'b-', 'a-']);
});
test('cleanup continues after a module stop fails', async () => {
  let stopped = false;
  const lifecycle = new ModuleLifecycle([
    { ...moduleOf('a'), async stop() { stopped = true; } },
    { ...moduleOf('b'), async stop() { throw new Error('failed'); } },
  ]);
  await lifecycle.start(fixture().context);
  await assert.rejects(lifecycle.stop(), AggregateError);
  assert.equal(stopped, true);
});
test('registry rejects command collisions and registration after sealing', () => {
  const registry = new Registry();
  registry.command(commandOf());
  assert.throws(() => registry.command(commandOf()), /Tekrarlanan/);
  registry.seal();
  assert.throws(() => registry.on(Events.ClientReady, () => {}), /kapandı/);
  assert.throws(() => registry.afterCommand(() => {}), /kapandı/);
});
test('event boundary catches sync and async errors and detaches listeners', async () => {
  const f = fixture();
  const tasks = new TaskGroup(f.logger);
  const registry = new Registry();
  registry.on(Events.Warn, () => { throw new Error('sync'); });
  registry.on(Events.Warn, async () => { throw new Error('async'); });
  registry.seal();
  const detach = registry.bind(f.context, tasks);
  f.client.emit(Events.Warn, 'test');
  await tasks.drain();
  assert.equal(f.logs.length, 2);
  detach();
  assert.equal(f.client.listenerCount(Events.Warn), 0);
});
test('task drain waits for in-flight work and close rejects new work', async () => {
  const tasks = new TaskGroup(fixture().logger);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  let completed = false;
  tasks.run('test', async () => { await pending; completed = true; });
  tasks.close();
  tasks.run('ignored', () => { assert.fail('must not run'); });
  release();
  await tasks.drain();
  assert.equal(completed, true);
});
test('permission denial never executes command', async () => {
  let executed = false;
  const command = commandOf({ userPermissions: 8n, async execute() { executed = true; } });
  const f = interactionOf({ memberPermissions: { has: () => false } });
  await createRouter(new Map([['test', command]]), fixture().context)(f.interaction);
  assert.equal(executed, false);
  assert.match(JSON.stringify(f.responses), /yetkin yok/);
});
test('deferred policy rejection edits the pending response', async () => {
  const command = commandOf({ defer: 'ephemeral', policies: [() => { throw new UserError('limit'); }] });
  const f = interactionOf({ reply: async () => { assert.fail('already deferred'); } });
  await createRouter(new Map([['test', command]]), fixture().context)(f.interaction);
  assert.deepEqual(f.responses, [{ content: 'limit' }]);
});
test('failure to send error reply is contained', async () => {
  const f = fixture();
  const i = interactionOf({ reply: async () => { throw new Error('Missing access'); } });
  await createRouter(new Map(), f.context)(i.interaction);
  assert.equal(f.logs.length, 1);
});
test('autocomplete fallback responds with an empty list', async () => {
  const responses: unknown[] = [];
  const f = interactionOf({ isChatInputCommand: () => false, isAutocomplete: () => true,
    respond: async (data: unknown) => { responses.push(data); } });
  await createRouter(new Map(), fixture().context)(f.interaction);
  assert.deepEqual(responses, [[]]);
});
test('command receives execution context', async () => {
  const context = fixture().context;
  const command = commandOf({ async execute(_interaction: ChatInputCommandInteraction, received) { assert.equal(received, context); } });
  await createRouter(new Map([['test', command]]), context)(interactionOf().interaction);
});
test('logger masks credentials and interaction tokens', () => {
  const f = fixture();
  f.logger.error('secret-token', new Error('Bearer abc /interactions/123/private-token/callback'));
  assert.doesNotMatch(f.logs.join(''), /secret-token|Bearer abc|private-token/);
  assert.equal(JSON.parse(f.logs[0]!).level, 'error');
});
test('app can start empty and stop idempotently without Discord', async (t) => {
  t.mock.method(Client.prototype, 'login', async () => 'fake');
  t.mock.method(Client.prototype, 'destroy', async () => {});
  const app = createApp(readConfig({ DISCORD_GUILD_ID: '123456789012345678', DATABASE_PATH: ':memory:', DISCORD_TOKEN: 'fake' }), [], fixture().logger);
  await app.start();
  await app.stop();
  await app.stop();
  await assert.rejects(app.start(), /bir kez/);
});
test('app cleans up partially initialized modules after startup failure', async (t) => {
  t.mock.method(Client.prototype, 'destroy', async () => {});
  let stopped = false;
  const app = createApp(readConfig({ DISCORD_GUILD_ID: '123456789012345678', DATABASE_PATH: ':memory:', DISCORD_TOKEN: 'fake' }), [{ ...moduleOf('a'),
    async start() { throw new Error('failed'); }, async stop() { stopped = true; },
  }], fixture().logger);
  await assert.rejects(app.start());
  await app.stop();
  assert.equal(stopped, true);
});

test('command observers receive success, permission/policy rejection, unknown command and execution failures exactly once', async () => {
  const cases: Array<{ command?: Command; interaction?: Record<string, unknown>; outcome: CommandExecution['outcome'] }> = [
    { command: commandOf(), outcome: 'completed' },
    { command: commandOf({ userPermissions: 8n }), interaction: { memberPermissions: { has: () => false } }, outcome: 'rejected' },
    { command: commandOf({ botPermissions: 8n }), interaction: { appPermissions: { has: () => false } }, outcome: 'rejected' },
    { command: commandOf({ defer: 'ephemeral', policies: [() => { throw new UserError('limit'); }] }), outcome: 'rejected' },
    { outcome: 'rejected' },
    { command: commandOf({ async execute() { throw new Error('failed'); } }), outcome: 'failed' },
    { command: commandOf({ defer: 'public' }), interaction: { async deferReply() { throw new Error('defer failed'); } }, outcome: 'failed' },
  ];
  for (const item of cases) {
    const recorded: CommandExecution[] = [], f = interactionOf(item.interaction);
    await createRouter(new Map(item.command ? [['test', item.command]] : []), fixture().context,
      [(_context, execution) => { recorded.push(execution); }])(f.interaction);
    assert.equal(recorded.length, 1); assert.equal(recorded[0]!.outcome, item.outcome);
    assert.equal(recorded[0]!.interaction, f.interaction);
    if (item.outcome === 'completed') assert.equal(recorded[0]!.reason, undefined);
    else if (item.outcome === 'failed') assert.equal(recorded[0]!.reason, 'İşlem tamamlanamadı.');
    else assert.ok(recorded[0]!.reason);
  }
});

test('observers skip other guilds, DMs, autocomplete and buttons', async () => {
  let observed = 0;
  const route = createRouter(new Map([['test', commandOf()]]), fixture().context, [() => { observed++; }]);
  for (const overrides of [{ guildId: null }, { guildId: 'other' },
    { isChatInputCommand: () => false, isAutocomplete: () => true, respond: async () => {} },
    { isChatInputCommand: () => false, isAutocomplete: () => false }]) {
    await route(interactionOf(overrides).interaction);
  }
  assert.equal(observed, 0);
});

test('observer failures cannot change replies or expose arbitrary errors; later observers still run', async () => {
  const f = fixture(), interaction = interactionOf(); let second = 0;
  await createRouter(new Map([['test', commandOf({ async execute(i) { await i.reply({ content: 'OK' }); } })]]), f.context, [
    () => { throw Object.assign(new Error('private-payload'), { requestBody: 'private-payload' }); },
    async () => { second++; },
  ])(interaction.interaction);
  assert.deepEqual(interaction.responses, [{ content: 'OK' }]); assert.equal(second, 1);
  assert.match(f.logs.join(''), /Komut kaydı oluşturulamadı/);
  assert.equal(f.logs.join('').includes('private-payload'), false);
});

test('command observation still runs when the error reply itself fails', async () => {
  const recorded: CommandExecution[] = [];
  await createRouter(new Map(), fixture().context, [(_context, execution) => { recorded.push(execution); }])(
    interactionOf({ async reply() { throw new Error('no permission'); } }).interaction);
  assert.equal(recorded.length, 1); assert.equal(recorded[0]!.outcome, 'rejected');
});

test('app wires registered command observers to its live router', { timeout: 5000 }, async (t) => {
  let client!: Client, received!: CommandExecution, done!: () => void;
  const observed = new Promise<void>(resolve => { done = resolve; });
  t.mock.method(Client.prototype, 'login', async function (this: Client) { client = this; return 'fake'; });
  t.mock.method(Client.prototype, 'destroy', async () => {});
  const app = createApp(readConfig({ DISCORD_GUILD_ID: '123456789012345678', DATABASE_PATH: ':memory:', DISCORD_TOKEN: 'fake' }), [{
    id: 'test', register(registrar) {
      registrar.command(commandOf());
      registrar.afterCommand((_context, execution) => { received = execution; done(); });
    },
  }], fixture().logger);
  await app.start();
  client.emit(Events.InteractionCreate, interactionOf().interaction);
  await observed; await app.stop();
  assert.equal(received.outcome, 'completed');
});

test('WORDCHAIN_REPLIES defaults to on and accepts only switch values', () => {
  const base = { DISCORD_TOKEN: 'synthetic', DISCORD_GUILD_ID: '123456789012345678' };
  assert.equal(readConfig(base).modules.wordChainReplies, true);
  assert.equal(readConfig({ ...base, WORDCHAIN_REPLIES: 'off' }).modules.wordChainReplies, false);
  assert.throws(() => readConfig({ ...base, WORDCHAIN_REPLIES: 'maybe' }), /WORDCHAIN_REPLIES/);
});
