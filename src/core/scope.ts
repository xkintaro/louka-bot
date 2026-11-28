import { Events } from 'discord.js';

// Only infrastructure events are exempt from guild filtering.
const applicationEvents = new Set<string>([
  Events.ClientReady, Events.Error, Events.Warn, Events.Debug,
  Events.ShardError, Events.ShardReady, Events.ShardDisconnect,
  Events.ShardReconnecting, Events.ShardResume,
]);
const guildEvents = new Set<string>([Events.GuildCreate, Events.GuildDelete, Events.GuildUpdate, Events.GuildUnavailable]);

export function eventAllowed(name: string, args: readonly unknown[], guildId: string): boolean {
  if (applicationEvents.has(name)) return true;
  const first = args[0];
  if (!first || typeof first !== 'object') return false;
  if (guildEvents.has(name)) return 'id' in first && first.id === guildId;
  if ('guildId' in first) return first.guildId === guildId;
  if ('guild' in first && first.guild && typeof first.guild === 'object' && 'id' in first.guild) {
    return first.guild.id === guildId;
  }
  // Unknown shapes (e.g. reaction/bulk collections) need an explicit selector.
  return false;
}
