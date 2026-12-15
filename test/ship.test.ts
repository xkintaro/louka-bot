import test from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { Client, PermissionFlagsBits, type ChatInputCommandInteraction } from 'discord.js';
import { createShipModule, shipScore } from '../src/modules/ship/index.js';
import { readShipPairs } from '../src/config.js';
import { renderShip } from '../src/modules/ship/render.js';
import { Registry } from '../src/core/registry.js';
import { createRouter } from '../src/core/router.js';
import { createLogger } from '../src/core/logger.js';
import type { ExecutionContext } from '../src/core/contracts.js';

function avatar(color: string) {
  const canvas = createCanvas(64, 64);
  const ctx = canvas.getContext('2d'); ctx.fillStyle = color; ctx.fillRect(0, 0, 64, 64);
  return canvas.toBuffer('image/png');
}

test('ship renders a PNG with the supplied background and circular avatars for both score endpoints', async () => {
  for (const score of [0, 100]) {
    const png = await renderShip({ name: 'İpek', avatar: avatar('#123456') },
      { name: 'Çok uzun isim '.repeat(15), avatar: avatar('#654321') }, score);
    const image = await loadImage(png);
    assert.equal(image.width, 900); assert.equal(image.height, 450);
    const canvas = createCanvas(900, 450); const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0);
    assert.deepEqual([...ctx.getImageData(225, 220, 1, 1).data], [18, 52, 86, 255]);
    assert.deepEqual([...ctx.getImageData(675, 220, 1, 1).data], [101, 67, 33, 255]);
    // A background corner remains pink, rather than the avatar color or transparency.
    const corner = ctx.getImageData(0, 0, 1, 1).data;
    assert.ok(corner[0]! > corner[1]!); assert.equal(corner[3], 255);
  }
});

test('ship rejects scores outside the inclusive integer range', async () => {
  const person = { name: 'Test', avatar: avatar('#fff') };
  for (const score of [-1, 101, 1.5]) await assert.rejects(renderShip(person, person, score), RangeError);
});

function fixture() {
  const registry = new Registry(); createShipModule().register(registry);
  const urls: unknown[] = []; const replies: unknown[] = []; const defers: unknown[] = [];
  const controller = new AbortController();
  const person = (name: string) => ({ id: name === 'sender' ? '123456789012345678' : '234567890123456789', username: name, globalName: null,
    displayAvatarURL(options: unknown) { urls.push(options); return `https://cdn.discordapp.com/avatars/${name}/test.png`; } });
  const raw = {
    id: 'interaction', guildId: 'guild', commandName: 'ship', user: person('sender'),
    deferred: false, replied: false, appPermissions: { has: () => true },
    isChatInputCommand: () => true, isAutocomplete: () => false,
    options: { getUser(name: string, required: boolean) { assert.equal(name, 'user'); assert.equal(required, true); return person('target'); } },
    async deferReply(options: unknown) { defers.push(options); raw.deferred = true; },
    async editReply(options: unknown) { replies.push(options); },
  };
  const context: ExecutionContext = { client: new Client({ intents: [] }), guildId: 'guild',
    logger: createLogger(), signal: controller.signal };
  return { registry, raw, context, urls, replies, defers, controller, interaction: raw as unknown as ChatInputCommandInteraction };
}

test('ship publicly attaches the image and mentions only the two users', async (t) => {
  const f = fixture();
  const schema = f.registry.commands.get('ship')!.data.toJSON();
  assert.equal(schema.options?.[0]?.type, 6);
  assert.equal(f.registry.commands.get('ship')!.botPermissions, PermissionFlagsBits.AttachFiles);
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    requests.push(url); assert.ok(options.signal);
    return new Response(new Uint8Array(avatar('#345678')));
  });
  await createRouter(f.registry.commands, f.context)(f.interaction);
  assert.deepEqual(f.defers, [{}]);
  assert.equal(requests.length, 2); assert.match(requests[0]!, /sender/); assert.match(requests[1]!, /target/);
  assert.deepEqual(f.urls, Array.from({ length: 2 }, () => ({ extension: 'png', forceStatic: true, size: 512 })));
  const reply = f.replies[0] as { files: Array<{ attachment: Buffer; name: string }>; content: string; allowedMentions: unknown };
  assert.equal(reply.content, '<@123456789012345678> ❤️ <@234567890123456789>');
  assert.deepEqual(reply.allowedMentions, { parse: [], users: ['123456789012345678', '234567890123456789'] });
  assert.equal(reply.files[0]?.name, 'ship.png');
  assert.equal((await loadImage(reply.files[0]!.attachment)).width, 900);
});

test('ship does not send an image when avatar download fails', async (t) => {
  const f = fixture();
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }));
  await assert.rejects(f.registry.commands.get('ship')!.execute(f.interaction, f.context), /Avatar alınamadı/);
  assert.deepEqual(f.replies, []);
});

test('ship downloads one avatar for a self-pair while still rendering both positions', async t => {
  const f = fixture(); let requests = 0;
  f.raw.options.getUser = () => f.raw.user;
  t.mock.method(globalThis, 'fetch', async () => { ++requests; return new Response(new Uint8Array(avatar('#345678'))); });
  await f.registry.commands.get('ship')!.execute(f.interaction, f.context);
  assert.equal(requests, 1); assert.equal(f.replies.length, 1);
});

test('configured pairs always score 100 in either order; others stay random', () => {
  const a = '111111111111111111', b = '2222222222222222222', c = '333333333333333333';
  const pairs = readShipPairs({ SHIP_PERFECT_PAIRS: ` ${a}:${b} ` });
  assert.equal(shipScore(a, b, pairs, () => 7), 100);
  assert.equal(shipScore(b, a, pairs, () => 7), 100);
  assert.equal(shipScore(a, c, pairs, () => 7), 7);
  assert.equal(shipScore(a, a, pairs, () => 7), 7);
  assert.equal(readShipPairs({}).size, 0);
  assert.equal(readShipPairs({ SHIP_PERFECT_PAIRS: `${a}:${b},${a}:${c}` }).size, 2);
  for (const value of [a, `${a}:${a}`, `${a}:x`, `${a}:${b}:${c}`, `${a}:12`]) {
    assert.throws(() => readShipPairs({ SHIP_PERFECT_PAIRS: value }), /SHIP_PERFECT_PAIRS/);
  }
});
