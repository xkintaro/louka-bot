import { messages } from '../messages.js';
import { REST, Routes } from 'discord.js';
import { readDeployConfig, readFeatures, readStorageConfig } from '../config.js';
import { orderModules } from '../core/modules.js';
import { Registry } from '../core/registry.js';
import { createLogger } from '../core/logger.js';
import { createModules } from '../modules/index.js';
import { SqliteStore } from '../storage/database.js';

const logger = createLogger([process.env.DISCORD_TOKEN?.trim() ?? '']);
try {
  const registry = new Registry();
  const storage = readStorageConfig();
  const modules = createModules(new SqliteStore(storage.path, storage.backupDirectory), readFeatures());
  for (const module of orderModules(modules)) module.register(registry);
  registry.seal();
  const body = [...registry.commands.values()].map((command) => command.data.toJSON());
  console.log(JSON.stringify(body, null, 2));
  if (process.argv.includes('--apply')) {
    if (!body.length && !process.argv.includes('--allow-empty')) throw new Error(messages.cli.emptyDeploy);
    const config = readDeployConfig();
    const route = Routes.applicationGuildCommands(config.applicationId, config.guildId);
    await new REST({ version: '10' }).setToken(config.token).put(route, { body });
    logger.info(messages.logs.commandsDeployed(config.guildId, body.length));
  }
} catch (error) { logger.error(messages.logs.commandsDeployFailed, error); process.exitCode = 1; }
