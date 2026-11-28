import { messages } from './messages.js';
import { Client, Events, GatewayIntentBits } from 'discord.js';
import type { readConfig } from './config.js';
import type { BotModule, ExecutionContext } from './core/contracts.js';
import type { Logger } from './core/logger.js';
import { ModuleLifecycle, orderModules } from './core/modules.js';
import { Registry } from './core/registry.js';
import { createRouter } from './core/router.js';
import { TaskGroup } from './core/tasks.js';
import { SqliteStore } from './storage/database.js';
import { acquireProcessLock } from './core/process-lock.js';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { SimpleShardingStrategy } from '@discordjs/ws';
import { abortableGatewayStrategy } from './core/gateway-strategy.js';

export function createApp(config: ReturnType<typeof readConfig>, modules: readonly BotModule[] | ((database: SqliteStore) => readonly BotModule[]), logger: Logger) {
  const database = new SqliteStore(config.storage.path, config.storage.backupDirectory, config.storage.backupKeep);
  const ordered = orderModules(typeof modules === 'function' ? modules(database) : modules);
  const registry = new Registry();
  for (const module of ordered) module.register(registry);
  registry.seal();
  const controller = new AbortController();
  const client = new Client({
    intents: [...new Set([GatewayIntentBits.Guilds, ...ordered.flatMap((module) => module.intents ?? [])])],
    partials: [...new Set(ordered.flatMap((module) => module.partials ?? []))],
    allowedMentions: { parse: [], repliedUser: false },
    ws: { buildStrategy: manager => abortableGatewayStrategy(new SimpleShardingStrategy(manager), controller.signal) },
  });
  const context: ExecutionContext = { client, guildId: config.guildId, logger, signal: controller.signal };
  const lifecycle = new ModuleLifecycle(ordered);
  const tasks = new TaskGroup(logger);
  const route = createRouter(registry.commands, context, registry.commandObservers);
  let unbind = () => {};
  let startup: Promise<void> | undefined;
  let stopping: Promise<void> | undefined;
  let backupTimer: ReturnType<typeof setInterval> | undefined;
  let loggingIn = false;
  let destroyed: Promise<void> | undefined;
  const destroyClient = () => destroyed ??= client.destroy();
  let releaseLock: (() => Promise<void>) | undefined;
  let healthTimer: ReturnType<typeof setInterval> | undefined;
  const loop = monitorEventLoopDelay({ resolution: 20 });

  client.on(Events.Error, (error) => logger.error(messages.logs.discordError, error));
  client.on(Events.ShardError, (error, shardId) => logger.error(messages.logs.gatewayError(shardId), error));
  client.on(Events.ShardDisconnect, (event, shardId) => logger.warn(messages.logs.gatewayDisconnected(shardId, event.code)));
  client.on(Events.ShardResume, shardId => logger.info(messages.logs.gatewayResumed(shardId)));
  client.on(Events.Warn, (warning) => logger.warn(messages.logs.discordWarning, warning));
  client.once(Events.ClientReady, (ready) => {
    if (controller.signal.aborted) return;
    logger.info(messages.logs.ready({ userId: ready.user.id, moduleCount: ordered.length, commandCount: registry.commands.size }));
    // The server's command list follows the feature switches; switched-off commands disappear from Discord.
    if (config.commandSync && ready.application) {
      const body = [...registry.commands.values()].map(command => command.data.toJSON());
      tasks.run(messages.logs.commandSyncFailed, async () => {
        await ready.application.commands.set(body, config.guildId);
        logger.info(messages.logs.commandsSynced(body.length));
      });
    }
  });

  async function start(): Promise<void> {
    if (startup || stopping) throw new Error(messages.errors.appAlreadyStarted);
    startup = (async () => {
      if (config.storage.path !== ':memory:') releaseLock = await acquireProcessLock(config.guildId);
      controller.signal.throwIfAborted();
      await database.backupBeforeMigration();
      controller.signal.throwIfAborted();
      database.open();
      if (config.storage.backupDays) {
        // Checked hourly against the newest backup's age; a failed backup is logged and does not stop the bot.
        const scheduled = () => { void database.backupIfDue(config.storage.backupDays).catch((error: unknown) => logger.error(messages.logs.backupFailed, error)); };
        scheduled();
        backupTimer = setInterval(scheduled, 3_600_000);
        backupTimer.unref();
      }
      await lifecycle.start(context);
      controller.signal.throwIfAborted();
      unbind = registry.bind(context, tasks);
      client.on(Events.InteractionCreate, (interaction) => tasks.run(messages.logs.interactionError, () => route(interaction)));
      loggingIn = true;
      const login = client.login(config.token);
      // Observe late completion even when the SDK request cannot itself be aborted.
      void login.then(async () => { if (controller.signal.aborted) await client.destroy(); }, () => {}).catch(() => {});
      try {
        await new Promise<void>((resolve, reject) => {
          const abort = () => reject(controller.signal.reason);
          controller.signal.addEventListener('abort', abort, { once: true });
          if (controller.signal.aborted) abort();
          void login.then(() => resolve(), reject).finally(() => controller.signal.removeEventListener('abort', abort));
        });
        controller.signal.throwIfAborted();
      } finally { loggingIn = false; }
      loop.enable();
      healthTimer = setInterval(() => {
        const memory = process.memoryUsage();
        logger.info(messages.logs.health, { activeTasks: tasks.size, rssBytes: memory.rss, heapBytes: memory.heapUsed,
          eventLoopP99Ms: Number((loop.percentile(99) / 1e6).toFixed(2)), eventLoopMaxMs: Number((loop.max / 1e6).toFixed(2)),
          ready: client.isReady(), gatewayPingMs: client.ws.ping });
        loop.reset();
      }, 60_000);
      healthTimer.unref();
    })();
    await startup;
  }

  function stop(): Promise<void> {
    stopping ??= (async () => {
      tasks.close();
      const interruptLogin = loggingIn;
      controller.abort();
      unbind();
      // Ready handlers keep REST until drained; an unfinished login is interrupted first.
      // A destroy failure is rethrown by the final cleanup, after other resources close.
      if (interruptLogin) await destroyClient().catch(() => {});
      await startup?.catch(() => {});
      clearInterval(backupTimer);
      clearInterval(healthTimer);
      loop.disable();
      await tasks.drain();
      try { await lifecycle.stop(); } finally {
        try { await database.close(); } finally {
          try { await destroyClient(); } finally { await releaseLock?.(); }
        }
      }
    })();
    return stopping;
  }

  return { start, stop, database, client };
}
