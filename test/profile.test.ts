import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { Client, PermissionFlagsBits, type ChatInputCommandInteraction } from 'discord.js';
import { SqliteStore } from '../src/storage/database.js';
import { CountingService } from '../src/modules/counting/service.js';
import { createProfileModule } from '../src/modules/profile/index.js';
import { renderProfile } from '../src/modules/profile/render.js';
import { Registry } from '../src/core/registry.js';
import { createRouter } from '../src/core/router.js';
import { createLogger } from '../src/core/logger.js';
import type { ExecutionContext } from '../src/core/contracts.js';

function avatar() {
  const canvas = createCanvas(64, 64), ctx = canvas.getContext('2d');
  ctx.fillStyle = '#123456'; ctx.fillRect(0, 0, 64, 64);
  return canvas.toBuffer('image/png');
}

test('profile card renders zero and large totals, Turkish/long names and the supplied avatar', async () => {
  for (const total of [0, Number.MAX_SAFE_INTEGER]) {
    const png = await renderProfile({ name: 'İpek Şağ '.repeat(30), avatar: avatar(), stats: { countingMoves: total, wordChainMoves: total } });
    const image = await loadImage(png);
    assert.equal(image.width, 1000); assert.equal(image.height, 500);
    const canvas = createCanvas(1000, 500), ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0);
    assert.deepEqual([...ctx.getImageData(201, 221, 1, 1).data], [18, 52, 86, 255]);
    assert.equal(ctx.getImageData(0, 0, 1, 1).data[3], 255);
  }
});

function fixture(t: TestContext, target: boolean) {
  const store = new SqliteStore(':memory:', '.'); store.open(); t.after(() => store.close());
  const registry = new Registry(); createProfileModule(store).register(registry);
  const replies: unknown[] = [], defers: unknown[] = [], avatarOptions: unknown[] = [];
  const person = (id: string, name: string) => ({ id, globalName: null, username: name,
    displayAvatarURL(options: unknown) { avatarOptions.push(options); return `https://cdn.discordapp.com/avatars/${id}/test.png`; } });
  const self = person('111111111111111111', 'Self'), other = person('222222222222222222', 'Target');
  const raw = {
    id: 'interaction', guildId: 'guild', commandName: 'profile', user: self,
    deferred: false, replied: false, appPermissions: { has: () => true },
    isChatInputCommand: () => true, isAutocomplete: () => false,
    options: { getUser: () => target ? other : null },
    async deferReply(options: unknown) { defers.push(options); raw.deferred = true; },
    async editReply(options: unknown) { replies.push(options); },
  };
  const controller = new AbortController();
  const context: ExecutionContext = { client: new Client({ intents: [] }), guildId: 'guild',
    logger: createLogger([], { log() {} }), signal: controller.signal };
  return { store, registry, replies, defers, avatarOptions, controller, context, raw,
    interaction: raw as unknown as ChatInputCommandInteraction };
}

for (const target of [false, true]) {
  test(`profile publicly attaches ${target ? 'the selected user' : 'your own'} card without mentions`, async (t) => {
    const f = fixture(t, target), command = f.registry.commands.get('profile')!;
    assert.equal(command.botPermissions, PermissionFlagsBits.AttachFiles);
    assert.equal(command.userPermissions, undefined);
    const option = command.data.toJSON().options![0]!;
    assert.equal(option.name, 'user'); assert.equal(option.type, 6);
    assert.ok(!('required' in option && option.required));
    const game = new CountingService(f.store); game.setChannel('counting');
    game.play({ channelId: 'counting', userId: '111111111111111111', messageId: '100', content: '1' });
    const requests: string[] = [];
    t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
      requests.push(url); assert.ok(options.signal);
      return new Response(new Uint8Array(avatar()));
    });
    await createRouter(f.registry.commands, f.context)(f.interaction);
    assert.deepEqual(f.defers, [{}]);
    assert.equal(requests.length, 1);
    assert.ok(requests[0]!.includes(target ? '222222222222222222' : '111111111111111111'));
    assert.deepEqual(f.avatarOptions, [{ extension: 'png', forceStatic: true, size: 512 }]);
    const reply = f.replies[0] as { files: Array<{ attachment: Buffer; name: string }>; allowedMentions: unknown; content?: string };
    assert.equal(reply.content, undefined);
    assert.deepEqual(reply.allowedMentions, { parse: [] });
    assert.equal(reply.files[0]!.name, 'profile.png');
    assert.equal((await loadImage(reply.files[0]!.attachment)).width, 1000);
    assert.equal(f.store.db.prepare('SELECT * FROM users').all().length, 1);
    const expected = await renderProfile({ name: target ? 'Target' : 'Self', avatar: avatar(),
      stats: { countingMoves: target ? 0 : 1, wordChainMoves: 0 } });
    assert.deepEqual(reply.files[0]!.attachment, expected);
  });
}

test('profile stops on failed avatar download or shutdown without creating profile data', async (t) => {
  const f = fixture(t, false), command = f.registry.commands.get('profile')!;
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }));
  await assert.rejects(command.execute(f.interaction, f.context), /Avatar alınamadı/);
  fetchMock.mock.mockImplementation(async () => {
    f.controller.abort(); return new Response(new Uint8Array(avatar()));
  });
  await assert.rejects(command.execute(f.interaction, f.context));
  assert.deepEqual(f.replies, []);
  assert.equal(f.store.db.prepare('SELECT * FROM game_stats').all().length, 0);
  assert.equal(f.store.db.prepare('SELECT * FROM users').all().length, 0);
});
