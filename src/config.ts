import { messages } from './messages.js';
export function readConfig(env: NodeJS.ProcessEnv = process.env) {
  const token = env.DISCORD_TOKEN?.trim();
  if (!token || token === 'your_token_here') throw new Error(messages.errors.config.tokenRequired);
  const guildId = env.DISCORD_GUILD_ID?.trim();
  if (!guildId || !/^\d{17,20}$/.test(guildId)) throw new Error(messages.errors.config.guildInvalid);
  const shutdownTimeoutMs = Number(env.SHUTDOWN_TIMEOUT_MS ?? 10000);
  if (!Number.isSafeInteger(shutdownTimeoutMs) || shutdownTimeoutMs < 1000 || shutdownTimeoutMs > 60000) {
    throw new Error(messages.errors.config.shutdownTimeoutInvalid);
  }
  const commandSync = readSwitch(env, 'COMMAND_SYNC', true);
  return Object.freeze({ token, guildId, shutdownTimeoutMs, commandSync, features: readFeatures(env), storage: readStorageConfig(env),
    modules: readModuleOptions(env) });
}

export interface ModuleOptions {
  /** User pairs whose /ship result is always 100. */
  readonly shipPairs: ReadonlySet<string>;
  /** Whether word chain sends error and warning replies; reactions are always sent. */
  readonly wordChainReplies: boolean;
  /** Bot administrators for admin-only commands (now /counting and /wordchain); empty means Manage Server decides. */
  readonly botAdmins: ReadonlySet<string>;
}

export function readModuleOptions(env: NodeJS.ProcessEnv = process.env): ModuleOptions {
  return { shipPairs: readShipPairs(env), wordChainReplies: readSwitch(env, 'WORDCHAIN_REPLIES', true), botAdmins: readBotAdmins(env) };
}

/** Comma-separated user ids. */
export function readBotAdmins(env: NodeJS.ProcessEnv = process.env): ReadonlySet<string> {
  const ids = (env.BOT_ADMINS ?? '').split(',').map(id => id.trim()).filter(Boolean);
  if (!ids.every(id => /^\d{17,20}$/.test(id))) throw new Error(messages.errors.config.botAdminsInvalid);
  return new Set(ids);
}

/** Order-independent key for two users. */
export const shipPair = (first: string, second: string) => first < second ? `${first}:${second}` : `${second}:${first}`;

/** Pairs whose /ship result is always 100: comma-separated `id:id` entries. */
export function readShipPairs(env: NodeJS.ProcessEnv = process.env): ReadonlySet<string> {
  const pairs = new Set<string>();
  for (const entry of (env.SHIP_PERFECT_PAIRS ?? '').split(',')) {
    if (!entry.trim()) continue;
    const ids = entry.split(':').map(id => id.trim());
    if (ids.length !== 2 || !ids.every(id => /^\d{17,20}$/.test(id)) || ids[0] === ids[1]) {
      throw new Error(messages.errors.config.shipPairsInvalid);
    }
    pairs.add(shipPair(ids[0]!, ids[1]!));
  }
  return pairs;
}

/** One switch per slash command. A module runs only while at least one of its commands is on. */
export const FEATURES = ['counting', 'wordchain', 'profile', 'ship', 'avatar', 'banner', 'ping', 'jumpvoice',
  'clear', 'channel', 'warn', 'timeout', 'kick', 'ban', 'history', 'logs'] as const;
export type Feature = typeof FEATURES[number];
/** Games, profile and ship are on unless switched off; avatar, banner, ping, voice, moderation and logging must be switched on. */
export const DEFAULT_FEATURES: ReadonlySet<Feature> = new Set(['counting', 'wordchain', 'profile', 'ship']);
export const featureVariable = (feature: Feature) => `FEATURE_${feature.toUpperCase()}`;

export function readFeatures(env: NodeJS.ProcessEnv = process.env): ReadonlySet<Feature> {
  return new Set(FEATURES.filter(feature => readSwitch(env, featureVariable(feature), DEFAULT_FEATURES.has(feature))));
}

const ON = new Set(['on', 'true', '1']), OFF = new Set(['off', 'false', '0']);
function readSwitch(env: NodeJS.ProcessEnv, name: string, fallback: boolean): boolean {
  const value = env[name]?.trim().toLowerCase();
  if (!value) return fallback;
  if (ON.has(value)) return true;
  if (OFF.has(value)) return false;
  throw new Error(messages.errors.config.switchInvalid(name));
}

export function readStorageConfig(env: NodeJS.ProcessEnv = process.env) {
  const path = env.DATABASE_PATH?.trim() || 'data/louka.sqlite';
  const backupDirectory = env.DATABASE_BACKUP_DIR?.trim() || 'backups';
  // Days between automatic backups; 0 turns them off. Restarts do not add backups.
  const backupDays = Number(env.DATABASE_BACKUP_DAYS?.trim() || 7);
  if (!Number.isSafeInteger(backupDays) || backupDays < 0 || backupDays > 365) throw new Error(messages.errors.config.backupDaysInvalid);
  const backupKeep = Number(env.DATABASE_BACKUP_KEEP?.trim() || 4);
  if (!Number.isSafeInteger(backupKeep) || backupKeep < 0 || backupKeep > 1000) throw new Error(messages.errors.config.backupKeepInvalid);
  return { path, backupDirectory, backupDays, backupKeep };
}

export function readDeployConfig(env: NodeJS.ProcessEnv = process.env) {
  const config = readConfig(env);
  const applicationId = env.DISCORD_APPLICATION_ID?.trim();
  if (!applicationId || !/^\d{17,20}$/.test(applicationId)) throw new Error(messages.errors.config.applicationInvalid);
  return { ...config, applicationId };
}
