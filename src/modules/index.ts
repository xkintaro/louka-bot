import type { BotModule, Registrar } from '../core/contracts.js';
import { FEATURES, type Feature, type ModuleOptions } from '../config.js';
import type { SqliteStore } from '../storage/database.js';
import { createCountingModule } from './counting/index.js';
import { createWordChainModule } from './word-chain/index.js';
import { createModerationModule } from './moderation/index.js';
import { createProfileImagesModule } from './profile-images/index.js';
import { createShipModule } from './ship/index.js';
import { createVoiceIdleModule } from './voice-idle/index.js';
import { createUtilityModule } from './utility/index.js';
import { createProfileModule } from './profile/index.js';
import { createLoggingModule } from './logging/index.js';
import { createPunishmentsModule } from './punishments/index.js';
import { AuditLogService } from './logging/service.js';
import { LoggingSettings } from './logging/settings.js';

/**
 * Explicit imports preserve type checking and deterministic dependency wiring. Each module lists the commands
 * it registers; a module with all of its commands switched off is not created, so it adds no intents or events.
 */
export function createModules(database: SqliteStore, features: ReadonlySet<Feature> = new Set(FEATURES),
  options: ModuleOptions = { shipPairs: new Set(), wordChainReplies: true, botAdmins: new Set() }): readonly BotModule[] {
  const audit = new AuditLogService(new LoggingSettings(database));
  const modules: Array<[readonly Feature[], () => BotModule]> = [
    [['counting'], () => createCountingModule(database, options.botAdmins)],
    [['wordchain'], () => createWordChainModule(database, options.wordChainReplies, options.botAdmins)],
    [['clear', 'channel'], () => createModerationModule(audit, database)],
    [['avatar', 'banner'], () => createProfileImagesModule()],
    [['ship'], () => createShipModule(options.shipPairs)],
    [['jumpvoice'], () => createVoiceIdleModule(database)],
    [['ping'], () => createUtilityModule()],
    [['profile'], () => createProfileModule(database)],
    [['warn', 'timeout', 'kick', 'ban', 'history'], () => createPunishmentsModule(database)],
    [['logs'], () => createLoggingModule(audit)],
  ];
  return modules.filter(([commands]) => commands.some(command => features.has(command)))
    .map(([commands, create]) => commands.every(command => features.has(command)) ? create() : onlyEnabled(create(), features));
}

/** Registers the module without its switched-off commands; its events stay, as other commands may rely on them. */
function onlyEnabled(module: BotModule, features: ReadonlySet<Feature>): BotModule {
  return {
    ...module,
    register(registrar) {
      module.register({
        command: command => { if (features.has(command.data.toJSON().name as Feature)) registrar.command(command); },
        afterCommand: observer => registrar.afterCommand(observer),
        afterReset: observer => registrar.afterReset(observer),
        reportReset: (context, execution) => registrar.reportReset(context, execution),
        on: ((name, handler, guildId) => registrar.on(name, handler, guildId)) as Registrar['on'],
      });
    },
  };
}
