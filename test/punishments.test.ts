import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Client, type ChatInputCommandInteraction } from 'discord.js';
import { SqliteStore } from '../src/storage/database.js';
import { Registry } from '../src/core/registry.js';
import { createLogger } from '../src/core/logger.js';
import { createPunishmentsModule } from '../src/modules/punishments/index.js';
import { ModerationCases } from '../src/modules/punishments/cases.js';
import type { CommandResult, ExecutionContext } from '../src/core/contracts.js';

const MOD = '111111111111111111', TARGET = '222222222222222222', OWNER = '333333333333333333', BOT = '444444444444444444', HIGH = '555555555555555555';

interface FakeMember {
  id: string; roles: { highest: { position: number; comparePositionTo(other: { position: number }): number } };
  moderatable: boolean; kickable: boolean; bannable: boolean; timedOut: boolean; communicationDisabledUntilTimestamp: number | null;
  permissions: { has(permission: bigint): boolean };
  timeouts: Array<[number | null, string | undefined]>; kicked?: string;
  isCommunicationDisabled(): boolean; timeout(ms: number | null, reason?: string): Promise<void>; kick(reason?: string): Promise<void>;
}

function fixture(t: TestContext) {
  const store = new SqliteStore(':memory:', '.'); store.open();
  const registry = new Registry(), module = createPunishmentsModule(store);
  module.register(registry);
  t.after(async () => { await module.stop?.(); await store.close(); });
  const members = new Map<string, FakeMember>();
  const member = (id: string, position: number, overrides: Partial<FakeMember> = {}) => {
    const value: FakeMember = {
      id, roles: { highest: { position, comparePositionTo(other) { return this.position - other.position; } } },
      moderatable: true, kickable: true, bannable: true, timedOut: false, timeouts: [], communicationDisabledUntilTimestamp: null,
      permissions: { has: () => false },
      isCommunicationDisabled() { return this.timedOut; },
      async timeout(ms, reason) {
        this.timeouts.push([ms, reason]); this.timedOut = ms !== null; this.communicationDisabledUntilTimestamp = ms === null ? null : Date.now() + ms;
      },
      async kick(reason) { if (reason !== undefined) this.kicked = reason; members.delete(this.id); },
      ...overrides,
    };
    members.set(id, value);
    return value;
  };
  member(MOD, 10); member(BOT, 50); member(OWNER, 100); member(HIGH, 20);
  const bans = new Set<string>(), banCalls: Array<[string, unknown]> = [];
  const notFound = (code: number) => Object.assign(new Error('not found'), { code });
  const guild = {
    ownerId: OWNER,
    members: {
      async fetch(arg: string | { user: string }) {
        const found = members.get(typeof arg === 'string' ? arg : arg.user);
        if (!found) throw notFound(10007);
        return found;
      },
      async fetchMe() { return members.get(BOT)!; },
    },
    bans: {
      async fetch({ user }: { user: string }) { if (!bans.has(user)) throw notFound(10026); return { user: { id: user } }; },
      async create(id: string, options: unknown) { bans.add(id); banCalls.push([id, options]); },
      async remove(id: string) { bans.delete(id); },
    },
  };
  const client = new Client({ intents: [] });
  t.mock.method(client.guilds, 'fetch', async () => guild as never);
  const warnings: string[] = [];
  const context: ExecutionContext = { client, guildId: 'guild', signal: new AbortController().signal,
    logger: createLogger([], { log: (line: string) => { warnings.push(line); } }) };
  const replies: string[] = [];
  async function run(name: string, sub: string | null, options: Record<string, unknown> = {}, manage = true) {
    const raw = {
      id: '900', guildId: 'guild', commandName: name, user: { id: MOD, username: 'moderator' },
      memberPermissions: { has: () => manage },
      options: {
        getSubcommand: () => sub,
        getUser: (key: string) => options[key] ? { id: options[key], username: 'target' } : null,
        getString: (key: string) => (options[key] as string | undefined) ?? null,
        getInteger: (key: string) => (options[key] as number | undefined) ?? null,
      },
      async editReply(data: string | { content: string }) { replies.push(typeof data === 'string' ? data : data.content); },
    } as unknown as ChatInputCommandInteraction;
    return await registry.commands.get(name)!.execute(raw, context) as CommandResult | undefined;
  }
  return { store, cases: new ModerationCases(store), members, member, bans, banCalls, run, replies, warnings };
}

test('case store numbers cases, removes only active warnings and keeps the policy pair consistent', (t) => {
  const store = new SqliteStore(':memory:', '.'); store.open(); t.after(() => store.close());
  const cases = new ModerationCases(store);
  const first = cases.add({ kind: 'warn', userId: TARGET, moderatorId: MOD, reason: 'a' });
  const second = cases.add({ kind: 'kick', userId: TARGET, moderatorId: MOD, reason: null });
  assert.equal(second, first + 1);
  assert.equal(cases.activeWarnings(TARGET).length, 1);
  assert.equal(cases.removeWarning(second, MOD), undefined);
  assert.equal(cases.removeWarning(first, MOD)?.caseId, first);
  assert.equal(cases.removeWarning(first, MOD), undefined);
  assert.equal(cases.activeWarnings(TARGET).length, 0);
  assert.deepEqual(cases.history(TARGET).map(value => [value.kind, value.removed]), [['kick', false], ['warn', true]]);
  assert.throws(() => cases.add({ kind: 'warn', userId: 'bad', moderatorId: MOD, reason: null }));
  assert.equal(cases.policy(), null);
  cases.setPolicy({ threshold: 3, durationMs: 3_600_000 });
  assert.deepEqual(cases.policy(), { threshold: 3, durationMs: 3_600_000 });
  assert.throws(() => store.prepare('UPDATE warning_policy SET threshold = 3, duration_ms = NULL').run());
  cases.setPolicy(null);
  assert.equal(cases.policy(), null);
});

test('hierarchy rejects self, the bot, the owner, equal or higher roles and members the bot cannot manage', async (t) => {
  const f = fixture(t);
  f.member(TARGET, 5);
  await assert.rejects(f.run('warn', 'add', { user: MOD, reason: 'x' }), /Kendine/);
  await assert.rejects(f.run('warn', 'add', { user: BOT, reason: 'x' }), /Bana işlem/);
  await assert.rejects(f.run('kick', null, { user: OWNER, reason: 'x' }), /Sunucu sahibine/);
  await assert.rejects(f.run('timeout', 'add', { user: HIGH, duration: 60_000, reason: 'x' }), /düşük değil/);
  f.members.get(TARGET)!.kickable = false;
  await assert.rejects(f.run('kick', null, { user: TARGET, reason: 'x' }), /yetkim yetmiyor/);
  await assert.rejects(f.run('warn', 'add', { user: '666666666666666666', reason: 'x' }), /sunucuda değil/);
  assert.equal(f.cases.history(TARGET).length, 0);
});

test('warnings are recorded, listed and trigger the automatic timeout at every threshold multiple', async (t) => {
  const f = fixture(t), target = f.member(TARGET, 5);
  await assert.rejects(f.run('warn', 'setup', { count: 2, duration: 3_600_000 }, false), /yetkin yok/);
  await f.run('warn', 'setup', { count: 2, duration: 3_600_000 });
  assert.equal(f.replies.at(-1), 'Otomatik ceza: 2 uyarı → 1 saat susturma');
  const first = await f.run('warn', 'add', { user: TARGET, reason: 'spam' });
  assert.match(f.replies.at(-1)!, /^Vaka #1: <@222222222222222222> uyarıldı\.$/);
  assert.equal(first!.audit.title, 'Uyarı verildi');
  assert.equal(target.timeouts.length, 0);
  const second = await f.run('warn', 'add', { user: TARGET, reason: 'küfür' });
  assert.equal(f.replies.at(-1), 'Vaka #2: <@222222222222222222> uyarıldı.\nVaka #3: otomatik olarak 1 saat susturuldu.');
  assert.deepEqual(target.timeouts, [[3_600_000, 'Otomatik ceza: 2 uyarı']]);
  assert.ok(second!.audit.fields.some(field => field.name === 'Otomatik ceza'));
  assert.equal(f.cases.history(TARGET).find(value => value.kind === 'timeout')?.moderatorId, BOT);
  await f.run('warn', 'list', { user: TARGET });
  assert.match(f.replies.at(-1)!, /Aktif uyarı: 2/);
  assert.match(f.replies.at(-1)!, /\*\*#2\*\* · Uyarı · <t:\d+:d> · <@111111111111111111> · küfür/);
  await f.run('warn', 'remove', { case: 1 });
  assert.equal(f.replies.at(-1), 'Vaka #1 kaldırıldı.');
  await assert.rejects(f.run('warn', 'remove', { case: 3 }), /Aktif uyarı bulunamadı/);
  // Warnings already punished do not count again; two new ones are needed.
  target.timedOut = false; target.communicationDisabledUntilTimestamp = null; target.moderatable = false;
  await f.run('warn', 'add', { user: TARGET, reason: 'tekrar' });
  assert.equal(f.replies.at(-1), 'Vaka #4: <@222222222222222222> uyarıldı.');
  await f.run('warn', 'add', { user: TARGET, reason: 'tekrar' });
  assert.match(f.replies.at(-1)!, /Otomatik ceza uygulanamadı\./);
});

test('timeout, kick and ban perform the Discord action, record a case and summarize it for the log', async (t) => {
  const f = fixture(t), target = f.member(TARGET, 5);
  await assert.rejects(f.run('timeout', 'remove', { user: TARGET }), /susturulmamış/);
  const timeout = await f.run('timeout', 'add', { user: TARGET, duration: 600_000, reason: 'flood' });
  assert.deepEqual(target.timeouts, [[600_000, 'moderator: flood']]);
  assert.equal(f.replies.at(-1), 'Vaka #1: <@222222222222222222> 10 dakika susturuldu.');
  assert.deepEqual(timeout!.audit.fields.map(field => field.name), ['Hedef', 'Vaka', 'Neden', 'Süre']);
  await f.run('timeout', 'remove', { user: TARGET });
  assert.deepEqual(target.timeouts.at(-1), [null, 'moderator: Neden belirtilmedi']);
  await f.run('kick', null, { user: TARGET, reason: 'kural' });
  assert.equal(target.kicked, 'moderator: kural');
  await f.run('ban', 'add', { user: TARGET, reason: 'tekrar', delete: 86_400 });
  assert.deepEqual(f.banCalls, [[TARGET, { reason: 'moderator: tekrar', deleteMessageSeconds: 86_400 }]]);
  await assert.rejects(f.run('ban', 'add', { user: TARGET, reason: 'x' }), /zaten yasaklı/);
  await f.run('ban', 'remove', { user: TARGET });
  await assert.rejects(f.run('ban', 'remove', { user: TARGET }), /yasaklı değil/);
  assert.deepEqual(f.cases.history(TARGET).map(value => value.kind).reverse(), ['timeout', 'untimeout', 'kick', 'ban', 'unban']);
});

test('history summarizes counts, marks removed warnings and stays inside the message limit', async (t) => {
  const f = fixture(t);
  await f.run('history', null, { user: TARGET });
  assert.equal(f.replies.at(-1), 'Ceza kaydı yok.');
  for (let index = 0; index < 40; ++index) f.cases.add({ kind: 'warn', userId: TARGET, moderatorId: MOD, reason: 'x'.repeat(200) });
  f.cases.removeWarning(1, MOD);
  f.cases.add({ kind: 'ban', userId: TARGET, moderatorId: MOD, reason: '**kalın**' });
  await f.run('history', null, { user: TARGET });
  const text = f.replies.at(-1)!;
  assert.ok(text.length <= 2000);
  assert.ok(text.startsWith('<@222222222222222222> · Uyarı: 39 · Susturma: 0 · Atma: 0 · Yasak: 1'));
  assert.match(text, /\\\*\\\*kalın\\\*\\\*/);
  assert.match(text, /\+\d+ kayıt daha$/);
});

test('a banned user outside the server can still be banned by id without hierarchy data', async (t) => {
  const f = fixture(t), outsider = '777777777777777777';
  await f.run('ban', 'add', { user: outsider, reason: 'raid' });
  assert.deepEqual(f.banCalls.map(([id]) => id), [outsider]);
  assert.equal(f.replies.at(-1), 'Vaka #1: <@777777777777777777> yasaklandı.');
});

test('warning removal follows the hierarchy and a removed warning does not re-trigger an earlier punishment', async (t) => {
  const f = fixture(t); f.member(TARGET, 5);
  const own = f.cases.add({ kind: 'warn', userId: MOD, moderatorId: HIGH, reason: 'x' });
  const superior = f.cases.add({ kind: 'warn', userId: HIGH, moderatorId: OWNER, reason: 'x' });
  await assert.rejects(f.run('warn', 'remove', { case: own }), /Kendine/);
  await assert.rejects(f.run('warn', 'remove', { case: superior }), /düşük değil/);
  assert.equal(f.cases.activeWarnings(MOD).length, 1);
  await f.run('warn', 'setup', { count: 2, duration: 60_000 });
  await f.run('warn', 'add', { user: TARGET, reason: 'a' });
  await f.run('warn', 'add', { user: TARGET, reason: 'b' });
  const first = f.cases.activeWarnings(TARGET).at(-1)!.caseId;
  await f.run('warn', 'remove', { case: first });
  f.members.get(TARGET)!.timedOut = false;
  f.members.get(TARGET)!.communicationDisabledUntilTimestamp = null;
  await f.run('warn', 'add', { user: TARGET, reason: 'c' });
  assert.equal(f.members.get(TARGET)!.timeouts.length, 1);
});

test('the automatic timeout never shortens a longer timeout and administrators are refused clearly', async (t) => {
  const f = fixture(t), target = f.member(TARGET, 5);
  await f.run('timeout', 'add', { user: TARGET, duration: 604_800_000, reason: 'uzun' });
  await f.run('warn', 'setup', { count: 2, duration: 60_000 });
  await f.run('warn', 'add', { user: TARGET, reason: 'a' });
  await f.run('warn', 'add', { user: TARGET, reason: 'b' });
  assert.match(f.replies.at(-1)!, /zaten daha uzun süre susturulmuş/);
  assert.equal(target.timeouts.length, 1);
  target.permissions = { has: () => true };
  await assert.rejects(f.run('timeout', 'add', { user: TARGET, duration: 60_000, reason: 'x' }), /Yöneticiler susturulamaz/);
});

test('a storage failure after a successful Discord action still reports the action, without a case number', async (t) => {
  const f = fixture(t), target = f.member(TARGET, 5);
  t.mock.method(ModerationCases.prototype, 'add', () => { throw new Error('disk full'); });
  await f.run('kick', null, { user: TARGET, reason: 'kural' });
  assert.equal(target.kicked, 'moderator: kural');
  assert.equal(f.replies.at(-1), '<@222222222222222222> atıldı.');
  assert.ok(f.warnings.some(line => line.includes('vaka kaydedilemedi')));
});
