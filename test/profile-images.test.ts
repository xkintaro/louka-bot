import test from 'node:test';
import assert from 'node:assert/strict';
import { Client, User, type ChatInputCommandInteraction } from 'discord.js';
import { createProfileImagesModule } from '../src/modules/profile-images/index.js';
import { Registry } from '../src/core/registry.js';
import { createLogger } from '../src/core/logger.js';
import { createRouter } from '../src/core/router.js';
import type { ExecutionContext } from '../src/core/contracts.js';

class TestUser extends User {
  constructor(client: Client, data: { id: string; username: string; discriminator: string; avatar: string | null; banner: string | null }) {
    super(client as Client<true>, data);
  }
}

function fixture(name: 'avatar' | 'banner', avatar: string | null = 'a_avatar', banner: string | null = 'a_banner') {
  const registry = new Registry();
  createProfileImagesModule().register(registry);
  const client = new Client({ intents: [] });
  const user = new TestUser(client, { id: '123456789012345678', username: 'user', discriminator: '0', avatar, banner });
  let fetched = 0;
  user.fetch = async (force) => { assert.equal(force, true); fetched++; return user; };
  const replies: unknown[] = [];
  const defers: unknown[] = [];
  const raw = {
    id: 'interaction', guildId: 'guild', commandName: name, deferred: false, replied: false,
    appPermissions: { has: () => false },
    isChatInputCommand: () => true, isAutocomplete: () => false,
    options: { getUser(option: string, required: boolean) { assert.equal(option, 'user'); assert.equal(required, true); return user; } },
    async deferReply(options: unknown) { defers.push(options); raw.deferred = true; },
    async editReply(options: unknown) { replies.push(options); },
  };
  const controller = new AbortController();
  const context: ExecutionContext = { client, guildId: 'guild', logger: createLogger(), signal: controller.signal };
  return { registry, user, replies, defers, raw, context, controller, fetched: () => fetched,
    interaction: raw as unknown as ChatInputCommandInteraction };
}

test('avatar and banner send public plain URLs without requiring embed permissions', async () => {
  for (const name of ['avatar', 'banner'] as const) {
    const f = fixture(name);
    const command = f.registry.commands.get(name)!;
    assert.equal(command.botPermissions, undefined);
    const option = command.data.toJSON().options?.[0];
    assert.equal(option?.name, 'user');
    assert.equal(option?.type, 6);
    assert.equal(option && 'required' in option && option.required, true);
    await createRouter(f.registry.commands, f.context)(f.interaction);
    assert.deepEqual(f.defers, [{}]);
    const url = name === 'avatar' ? f.user.displayAvatarURL({ size: 4096 }) : f.user.bannerURL({ size: 4096 });
    assert.match(url!, /\.gif\?size=4096$/);
    assert.deepEqual(f.replies, [{ content: url, allowedMentions: { parse: [] } }]);
    assert.equal(f.fetched(), name === 'banner' ? 1 : 0);
  }
});

test('avatar uses the default image when the user has no custom avatar', async () => {
  const f = fixture('avatar', null);
  await f.registry.commands.get('avatar')!.execute(f.interaction, f.context);
  assert.deepEqual(f.replies, [{ content: f.user.defaultAvatarURL, allowedMentions: { parse: [] } }]);
});

test('banner without an image returns a short message', async () => {
  const f = fixture('banner', null, null);
  await f.registry.commands.get('banner')!.execute(f.interaction, f.context);
  assert.deepEqual(f.replies, [{ content: 'Bu kullanıcının banner resmi yok.', allowedMentions: { parse: [] } }]);
  assert.equal(f.fetched(), 1);
});

test('banner fetch failures and shutdown cannot produce an image response', async () => {
  const f = fixture('banner');
  f.user.fetch = async () => { throw new Error('API failure'); };
  await assert.rejects(f.registry.commands.get('banner')!.execute(f.interaction, f.context), /API failure/);
  assert.deepEqual(f.replies, []);
  const stopped = fixture('avatar'); stopped.controller.abort();
  await assert.rejects(stopped.registry.commands.get('avatar')!.execute(stopped.interaction, stopped.context));
  assert.deepEqual(stopped.replies, []);
});
