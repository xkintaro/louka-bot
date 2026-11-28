import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { ChannelType, Client, PermissionFlagsBits, PermissionsBitField, type ChatInputCommandInteraction } from 'discord.js';
import { SqliteStore } from '../src/storage/database.js';
import { createChannelCommand } from '../src/modules/moderation/channel.js';
import { createLogger } from '../src/core/logger.js';
import type { ExecutionContext } from '../src/core/contracts.js';

const CHANNEL = '333333333333333333', GUILD = 'guild';

function fixture(t: TestContext, initial: { allow?: bigint; deny?: bigint } | null = null, type = ChannelType.GuildText) {
  const store = new SqliteStore(':memory:', '.'); store.open(); t.after(() => store.close());
  const command = createChannelCommand(store);
  let overwrite = initial && { allow: new PermissionsBitField(initial.allow ?? 0n), deny: new PermissionsBitField(initial.deny ?? 0n) };
  const edits: Array<Record<string, boolean | null>> = [];
  let botHas = (_: readonly bigint[]) => true, rate = 0;
  const channel = {
    id: CHANNEL, type, guildId: GUILD,
    guild: { roles: { everyone: { id: GUILD } }, members: { fetchMe: async () => ({ id: 'bot' }), fetch: async () => ({ id: 'mod' }) } },
    permissionsFor: (member: { id: string }) => ({ has: (bits: bigint | readonly bigint[]) => member.id === 'bot' ? botHas([bits].flat()) : true }),
    permissionOverwrites: {
      cache: { get: () => overwrite },
      async edit(_role: unknown, options: Record<string, boolean | null>) {
        edits.push(options);
        let allow = overwrite?.allow.bitfield ?? 0n, deny = overwrite?.deny.bitfield ?? 0n;
        for (const [name, value] of Object.entries(options)) {
          const bit = PermissionFlagsBits[name as keyof typeof PermissionFlagsBits];
          allow &= ~bit; deny &= ~bit;
          if (value === true) allow |= bit; else if (value === false) deny |= bit;
        }
        overwrite = { allow: new PermissionsBitField(allow), deny: new PermissionsBitField(deny) };
      },
    },
    async setRateLimitPerUser(seconds: number) { rate = seconds; },
  };
  const client = new Client({ intents: [] });
  t.mock.method(client.channels, 'fetch', async () => channel as never);
  const context: ExecutionContext = { client, guildId: GUILD, signal: new AbortController().signal, logger: createLogger([], { log() {} }) };
  const replies: string[] = [];
  const run = (sub: string, options: Record<string, unknown> = {}) => command.execute({
    channelId: CHANNEL, user: { id: 'mod', username: 'moderator' },
    options: { getSubcommand: () => sub, getChannel: () => null, getString: (key: string) => (options[key] as string) ?? null,
      getInteger: (key: string) => (options[key] as number) ?? null },
    async editReply(data: string | { content: string }) { replies.push(typeof data === 'string' ? data : data.content); },
  } as unknown as ChatInputCommandInteraction, context);
  return { run, edits, replies, overwrite: () => overwrite, setBot: (fn: typeof botHas) => { botHas = fn; }, rate: () => rate };
}

test('unlock restores the exact @everyone state from before the lock, including deliberate denies', async (t) => {
  const f = fixture(t, { deny: PermissionFlagsBits.SendMessages, allow: PermissionFlagsBits.CreatePublicThreads });
  await f.run('lock');
  assert.equal(f.replies.at(-1), `<#${CHANNEL}> kilitlendi.`);
  await assert.rejects(f.run('lock'), /zaten kilitli/);
  await f.run('unlock');
  assert.equal(f.overwrite()!.deny.bitfield, PermissionFlagsBits.SendMessages);
  assert.equal(f.overwrite()!.allow.bitfield, PermissionFlagsBits.CreatePublicThreads);
  await assert.rejects(f.run('unlock'), /kilitli değil/);
});

test('a channel locked outside the bot is not unlocked by it, and lock needs the bits it sets', async (t) => {
  const f = fixture(t, { deny: PermissionFlagsBits.SendMessages });
  await assert.rejects(f.run('unlock'), /kilitli değil/);
  f.setBot(bits => !bits.includes(PermissionFlagsBits.CreatePrivateThreads));
  await assert.rejects(f.run('lock'), /yetkim yetersiz/);
  assert.equal(f.edits.length, 0);
});

test('slowmode applies to text channels only', async (t) => {
  const f = fixture(t);
  await f.run('slowmode', { seconds: 30 });
  assert.equal(f.rate(), 30);
  assert.equal(f.replies.at(-1), `<#${CHANNEL}> yavaş mod: 30 saniye.`);
  const news = fixture(t, null, ChannelType.GuildAnnouncement);
  await assert.rejects(news.run('slowmode', { seconds: 30 }), /metin kanalı/);
});
