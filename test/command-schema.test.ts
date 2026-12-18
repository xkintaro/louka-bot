import test from 'node:test';
import assert from 'node:assert/strict';
import { ChannelType, PermissionFlagsBits } from 'discord.js';
import { createModules } from '../src/modules/index.js';
import { Registry } from '../src/core/registry.js';
import { SqliteStore } from '../src/storage/database.js';

test('management commands use consistent subcommands without disable aliases', () => {
  const registry = new Registry();
  for (const module of createModules(new SqliteStore(':memory:', '.'))) module.register(registry);
  registry.seal();
  assert.deepEqual([...registry.commands.keys()].sort(),
    ['avatar', 'ban', 'banner', 'channel', 'clear', 'counting', 'history', 'jumpvoice', 'kick', 'logs', 'ping', 'profile', 'ship', 'timeout', 'warn', 'wordchain']);
  for (const name of ['counting', 'wordchain', 'jumpvoice', 'logs']) {
    const command = registry.commands.get(name)!;
    assert.equal(command.userPermissions, PermissionFlagsBits.ManageGuild);
    assert.equal(command.defer, 'ephemeral');
    const schema = command.data.toJSON();
    assert.equal(schema.default_member_permissions, PermissionFlagsBits.ManageGuild.toString());
    assert.deepEqual(schema.options!.map((sub) => sub.name),
      name === 'logs' ? ['setup', 'status', 'reset', 'category'] : name === 'wordchain' ? ['setup', 'status', 'reset', 'replies'] : ['setup', 'status', 'reset']);
    for (const sub of schema.options!.filter((sub) => sub.name !== 'category' && sub.name !== 'replies')) {
      assert.equal(sub.type, 1);
      const options = 'options' in sub ? sub.options ?? [] : [];
      if (sub.name === 'setup') {
        assert.equal(options.length, 1);
        const channel = options[0]!;
        assert.equal(channel.name, 'channel');
        assert.equal(channel.type, 7);
        assert.equal('required' in channel && channel.required, true);
        assert.deepEqual('channel_types' in channel && channel.channel_types,
          [name === 'jumpvoice' ? ChannelType.GuildVoice : ChannelType.GuildText]);
      } else assert.deepEqual(options, []);
    }
  }
});

test('moderation commands use subcommand roots, required reasons and Discord permissions', () => {
  const registry = new Registry();
  for (const module of createModules(new SqliteStore(':memory:', '.'))) module.register(registry);
  registry.seal();
  const expected = {
    warn: [PermissionFlagsBits.ModerateMembers, ['add', 'list', 'remove', 'setup', 'status', 'reset']],
    timeout: [PermissionFlagsBits.ModerateMembers, ['add', 'remove']],
    ban: [PermissionFlagsBits.BanMembers, ['add', 'remove']],
    channel: [PermissionFlagsBits.ManageChannels, ['lock', 'unlock', 'slowmode']],
    kick: [PermissionFlagsBits.KickMembers, []],
    history: [PermissionFlagsBits.ModerateMembers, []],
  } as const;
  for (const [name, [permission, subcommands]] of Object.entries(expected)) {
    const command = registry.commands.get(name)!, schema = command.data.toJSON();
    assert.equal(command.userPermissions, permission);
    assert.equal(schema.default_member_permissions, permission.toString());
    assert.equal(command.defer, 'ephemeral');
    const subs = (schema.options ?? []).filter((option) => option.type === 1).map((option) => option.name);
    assert.deepEqual(subs, subcommands);
  }
  const reason = (name: string, sub?: string) => {
    const options = registry.commands.get(name)!.data.toJSON().options ?? [];
    const scope = sub ? options.find((option) => option.name === sub) : undefined;
    const list = (scope && 'options' in scope ? scope.options : options) ?? [];
    return list.find((option) => option.name === 'reason') as { required?: boolean; max_length?: number } | undefined;
  };
  for (const [name, sub] of [['warn', 'add'], ['timeout', 'add'], ['ban', 'add'], ['kick', undefined]] as const) {
    assert.equal(reason(name, sub)?.required, true);
    assert.equal(reason(name, sub)?.max_length, 300);
  }
  for (const [name, sub] of [['timeout', 'remove'], ['ban', 'remove'], ['warn', 'remove']] as const) assert.notEqual(reason(name, sub)?.required, true);
});
