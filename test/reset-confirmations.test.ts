import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { ButtonStyle, Client, type ChatInputCommandInteraction } from 'discord.js';
import { ResetConfirmations } from '../src/modules/reset-confirmations.js';
import { Registry } from '../src/core/registry.js';
import { createLogger } from '../src/core/logger.js';
import { bindResetButtons } from './reset-helpers.js';
import type { ResetExecution } from '../src/core/contracts.js';

function fixture(t: import('node:test').TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const resets = new ResetConfirmations('test'); const registry = new Registry(); resets.register(registry);
  const reports: ResetExecution[] = [];
  registry.afterReset((_context, execution) => { reports.push(execution); });
  const replies: unknown[] = [], logs: string[] = [];
  const abort = new AbortController();
  const context = { client: new Client({ intents: [] }), guildId: 'guild', signal: abort.signal,
    logger: createLogger([], { log(line: string) { logs.push(line); } }) };
  const slash = (id = 'owner') => ({ id: '100', guildId: 'guild', user: { id },
    async editReply(data: unknown) { replies.push(data); } }) as unknown as ChatInputCommandInteraction;
  const buttons = bindResetButtons(registry, context, replies, 'owner');
  t.after(async () => { buttons.detach(); await resets.stop(); });
  let executed = 0;
  const ask = (owner = 'owner', valid: () => boolean = () => true) => resets.ask(slash(owner), context, 'İlerleme silinecek. Emin misin?',
    () => { executed++; return 'Sıfırlandı.'; }, valid);
  const prompt = () => replies.at(-1) as { components: Array<{ toJSON(): { components: Array<{ custom_id: string; label: string; style: ButtonStyle }> } }> };
  return { resets, registry, reports, replies, logs, abort, context, slash, buttons, ask, prompt, executed: () => executed };
}

test('reset prompts have red confirm and gray cancel buttons, and cancel changes nothing', async (t) => {
  const f = fixture(t); await f.ask();
  const components = f.prompt().components[0]!.toJSON().components;
  assert.deepEqual(components.map((button) => ({ label: button.label, style: button.style })), [
    { label: 'Sıfırla', style: ButtonStyle.Danger }, { label: 'Vazgeç', style: ButtonStyle.Secondary },
  ]);
  await f.buttons.click('cancel');
  assert.equal(f.executed(), 0);
  assert.deepEqual(f.replies.at(-1), { content: 'İşlem iptal edildi.', components: [], allowedMentions: { parse: [] } });
});

test('reset expires at thirty seconds and stale clicks cannot execute it', async (t) => {
  const f = fixture(t); await f.ask();
  t.mock.timers.tick(29999); await setImmediate(); assert.equal(f.replies.length, 1);
  t.mock.timers.tick(1); await setImmediate();
  assert.deepEqual(f.replies.at(-1), { content: 'Süre doldu.', components: [], allowedMentions: { parse: [] } });
  await f.buttons.click('confirm'); assert.equal(f.executed(), 0);
  assert.match(JSON.stringify(f.replies.at(-1)), /Onay geçersiz/);
  assert.deepEqual(f.reports.map(item => item.outcome), ['expired']);
});

test('replacement and shutdown report final outcomes once', async (t) => {
  const f = fixture(t);
  await f.ask(); await f.ask();
  assert.deepEqual(f.reports.map(item => item.outcome), ['superseded']);
  await f.resets.stop(); await f.resets.stop();
  assert.deepEqual(f.reports.map(item => item.outcome), ['superseded', 'shutdown']);
});

test('shutdown still reports its final outcome if closing the prompt fails', async (t) => {
  const g = fixture(t);
  const interaction = g.slash(); let calls = 0;
  interaction.editReply = async () => { if (++calls > 1) throw new Error('reply failed'); return {} as never; };
  await g.resets.ask(interaction, g.context, 'Prompt', () => 'Done');
  await g.resets.stop();
  assert.deepEqual(g.reports.map(item => item.outcome), ['shutdown']);
});

test('another user cannot consume a reset prompt and owner permissions are rechecked', async (t) => {
  const f = fixture(t); await f.ask();
  await f.buttons.click('confirm', { user: { id: 'other' } }); assert.equal(f.executed(), 0);
  await f.buttons.click('confirm', { guildId: 'other-guild' }); assert.equal(f.executed(), 0);
  await f.buttons.click('confirm'); assert.equal(f.executed(), 1);
  await f.ask();
  await f.buttons.click('confirm', { memberPermissions: { has: () => false } });
  assert.equal(f.executed(), 1); assert.match(JSON.stringify(f.replies.at(-1)), /yetkin yok/);
});

test('double clicks execute a reset at most once', async (t) => {
  const f = fixture(t); await f.ask(); let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const first = f.buttons.click('confirm', { deferUpdate: async () => pending });
  await setImmediate();
  const second = f.buttons.click('confirm'); await setImmediate();
  release(); await Promise.all([first, second]);
  assert.equal(f.executed(), 1);
});

test('concurrent administrators cannot both confirm an old reset', async (t) => {
  const f = fixture(t); await f.ask();
  const firstId = f.prompt().components[0]!.toJSON().components[0]!.custom_id;
  await f.ask('other'); const secondId = f.prompt().components[0]!.toJSON().components[0]!.custom_id;
  let release!: () => void; const pending = new Promise<void>((resolve) => { release = resolve; });
  const first = f.buttons.click('confirm', { customId: firstId, deferUpdate: async () => pending });
  const second = f.buttons.click('confirm', { customId: secondId, user: { id: 'other' }, deferUpdate: async () => pending });
  await setImmediate(); release(); await Promise.all([first, second]);
  assert.equal(f.executed(), 1);
});

test('changed configuration cancels a reset and failed actions remove the buttons', async (t) => {
  const f = fixture(t); await f.ask('owner', () => false);
  await f.buttons.click('confirm'); assert.equal(f.executed(), 0);
  assert.match(JSON.stringify(f.replies.at(-1)), /Ayar değişti/);
  await f.resets.ask(f.slash(), f.context, 'Emin misin?', () => { throw new Error('database failure'); });
  await f.buttons.click('confirm');
  assert.deepEqual(f.replies.at(-1), { content: 'İşlem tamamlanamadı.', components: [], allowedMentions: { parse: [] } });
  assert.equal(f.logs.length, 1);
});

test('abort during acknowledgement prevents the reset', async (t) => {
  const f = fixture(t); await f.ask(); let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  const click = f.buttons.click('confirm', { deferUpdate: async () => pending });
  await setImmediate(); f.abort.abort(); release(); await click;
  assert.equal(f.executed(), 0);
});

test('shutdown cancels pending prompts without waiting for the thirty second deadline', async (t) => {
  const g = fixture(t); await g.ask(); await g.resets.stop();
  assert.deepEqual(g.replies.at(-1), { content: 'İşlem iptal edildi.', components: [], allowedMentions: { parse: [] } });
  t.mock.timers.tick(30000); await setImmediate(); assert.equal(g.executed(), 0);
});

test('a new prompt replaces the same owners old prompt without resetting anything', async (t) => {
  const f = fixture(t); await f.ask();
  const oldId = f.prompt().components[0]!.toJSON().components[0]!.custom_id;
  await f.ask();
  await f.buttons.click('confirm', { customId: oldId }); assert.equal(f.executed(), 0);
  await f.buttons.click('confirm'); assert.equal(f.executed(), 1);
});

test('concurrent replacement prompts do not wait for an old close response or leave two active sessions', async t => {
  const f = fixture(t); let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const old = f.slash(); let edits = 0;
  old.editReply = async data => { if (++edits > 1) await blocked; else f.replies.push(data); return {} as never; };
  await f.resets.ask(old, f.context, 'Old', () => 'Old');
  await Promise.all([f.ask(), f.ask()]);
  const currentId = f.prompt().components[0]!.toJSON().components[0]!.custom_id;
  release(); await setImmediate();
  await f.buttons.click('confirm', { customId: currentId });
  assert.equal(f.executed(), 1);
  assert.deepEqual(f.reports.map(report => report.outcome), ['superseded', 'superseded', 'confirmed']);
});
