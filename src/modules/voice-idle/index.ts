import { messages } from '../../messages.js';
import { entersState, joinVoiceChannel, VoiceConnectionStatus, type VoiceConnection } from '@discordjs/voice';
import { ChannelType, Events, GatewayIntentBits, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { UserError, type BotModule, type ExecutionContext } from '../../core/contracts.js';
import type { SqliteStore } from '../../storage/database.js';
import { VoiceIdleSettings } from './settings.js';
import { VoiceIdleController } from './controller.js';
import { ResetConfirmations } from '../reset-confirmations.js';
import { replyCommitted } from '../command-helpers.js';

export interface VoiceIdleAdapter {
  join: typeof joinVoiceChannel;
  ready(connection: VoiceConnection, signal: AbortSignal): Promise<unknown>;
}
const defaultAdapter: VoiceIdleAdapter = {
  join: joinVoiceChannel,
  ready: (connection, signal) => entersState(connection, VoiceConnectionStatus.Ready, signal),
};

export function createVoiceIdleModule(database: SqliteStore, adapter: VoiceIdleAdapter = defaultAdapter): BotModule {
  const settings = new VoiceIdleSettings(database);
  const resets = new ResetConfirmations('voice');
  let controller: VoiceIdleController;
  let connection: VoiceConnection | undefined;
  let settingsRevision = 0;
  let automaticChannel: string | null = null;
  const observed = new WeakSet<VoiceConnection>();

  function disconnect() {
    const current = connection;
    connection = undefined;
    if (current && current.state.status !== VoiceConnectionStatus.Destroyed) current.destroy();
  }

  async function channelFor(id: string, context: ExecutionContext, checkCapacity: boolean) {
    const channel = await context.client.channels.fetch(id);
    if (!channel || channel.type !== ChannelType.GuildVoice || channel.guildId !== context.guildId) {
      throw new UserError(messages.voice.selectChannel);
    }
    const me = await channel.guild.members.fetchMe();
    const permissions = channel.permissionsFor(me);
    if (!permissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect])) {
      throw new UserError(messages.common.botPermissionDenied);
    }
    if (checkCapacity && channel.full && me.voice.channelId !== channel.id && !permissions.has(PermissionFlagsBits.MoveMembers)) {
      throw new UserError(messages.voice.channelFull);
    }
    return channel;
  }

  return {
    id: 'voice-idle',
    intents: [GatewayIntentBits.GuildVoiceStates],
    async start(context) {
      const saved = settings.state();
      automaticChannel = saved.enabled ? saved.channelId : null;
      controller = new VoiceIdleController({
        disconnect,
        connected: (id) => connection?.state.status === VoiceConnectionStatus.Ready && connection.joinConfig.channelId === id,
        async connect(id, signal) {
          signal.throwIfAborted();
          const channel = await channelFor(id, context, true);
          signal.throwIfAborted();
          // A Ready connection for the old channel must not count as successful arrival.
          if (connection && (connection.joinConfig.channelId !== id || connection.state.status !== VoiceConnectionStatus.Ready)) disconnect();
          const current = adapter.join({ channelId: id, guildId: context.guildId,
            adapterCreator: channel.guild.voiceAdapterCreator, selfMute: true, selfDeaf: true });
          connection = current;
          if (!observed.has(current)) {
            observed.add(current);
            current.on('error', (error) => { context.logger.warn(messages.logs.voiceError, error); controller.changed(); });
            current.on(VoiceConnectionStatus.Disconnected, () => {
              if (automaticChannel) controller.changed();

            });
          }
          try {
            await adapter.ready(current, AbortSignal.any([signal, AbortSignal.timeout(15_000)]));
            signal.throwIfAborted();
          } catch (error) {
            if (connection === current) disconnect();
            if (signal.aborted) throw error;
            context.logger.warn(messages.logs.voiceFailed, error);
            throw new UserError(messages.voice.connectionFailed);
          }
        },
      }, context.logger, context.signal);
    },
    async stop() { ++settingsRevision; await Promise.all([resets.stop(), controller?.stop()]); },
    register(registrar) {
      resets.register(registrar);
      registrar.on(Events.ClientReady, () => { if (automaticChannel) controller.configure(automaticChannel); });
      registrar.on(Events.VoiceStateUpdate, (context, _oldState, newState) => {
        if (newState.id === context.client.user?.id && automaticChannel && newState.channelId !== automaticChannel) controller.changed();
      });
      const data = new SlashCommandBuilder().setName('jumpvoice').setDescription(messages.voice.description)
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild);
      for (const action of ['setup', 'status', 'reset'] as const) {
        data.addSubcommand((sub) => {
          sub.setName(action).setDescription(messages.voice.descriptions[action]);
          if (action === 'setup') sub.addChannelOption((option) => option.setName('channel')
            .setDescription(messages.voice.channelOption).addChannelTypes(ChannelType.GuildVoice).setRequired(true));
          return sub;
        });
      }
      registrar.command({
        data, userPermissions: PermissionFlagsBits.ManageGuild, defer: 'ephemeral',
        async execute(interaction, context) {
          const action = interaction.options.getSubcommand();
          if (action === 'status') {
            const { channelId: saved, enabled } = settings.state();
            const actual = context.client.guilds.cache.get(context.guildId)?.members.me?.voice.channelId ?? null;
            const status = connection?.state.status;
            const connecting = status === VoiceConnectionStatus.Connecting || status === VoiceConnectionStatus.Signalling;
            const state = status === VoiceConnectionStatus.Ready && actual ? messages.voice.states.connected
              : connecting ? messages.voice.states.connecting : enabled ? messages.voice.states.retrying : messages.voice.states.disconnected;
            await interaction.editReply({ content: messages.voice.status({ channelId: saved, enabled,
              actualChannelId: actual, state }), allowedMentions: { parse: [] } });
            return;
          }
          if (action === 'reset') {
            const revision = settingsRevision;
            const snapshot = settings.state();
            await resets.ask(interaction, context, messages.voice.resetPrompt, () => {
              settings.setChannel(null);
              ++settingsRevision;
              automaticChannel = null;
              controller.configure(null);
              return messages.voice.resetDone;
            }, () => {
              const state = settings.state();
              return revision === settingsRevision && state.channelId === snapshot.channelId && state.enabled === snapshot.enabled;
            });
            return;
          }
          if (action !== 'setup') throw new UserError(messages.common.commandUnavailable);
          const selected = interaction.options.getChannel('channel', true);
          if (action === 'setup') {
            const revision = ++settingsRevision;
            const channel = await channelFor(selected.id, context, false);
            context.signal.throwIfAborted();
            if (revision !== settingsRevision) throw new UserError(messages.common.canceled);
            settings.setChannel(channel.id);
            automaticChannel = channel.id;
            controller.configure(channel.id);
            await replyCommitted(interaction, context, messages.voice.automaticChannel(channel.id));
          }
        },
      });
    },
  };
}
