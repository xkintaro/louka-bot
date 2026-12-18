import { messages } from '../../messages.js';
import { ChannelType, Events, GatewayIntentBits, SlashCommandBuilder } from 'discord.js';
import { UserError, type BotModule } from '../../core/contracts.js';
import type { SqliteStore } from '../../storage/database.js';
import { CountingService } from './service.js';
import { GameReplies, isOffTopic } from '../game-replies.js';
import { ResetConfirmations } from '../reset-confirmations.js';
import { adminAccess, gamePermissions, replyCommitted, textChannel } from '../command-helpers.js';

export function createCountingModule(database: SqliteStore, admins: ReadonlySet<string> = new Set()): BotModule {
  const game = new CountingService(database);
  const replies = new GameReplies();
  const access = adminAccess(admins);
  const resets = new ResetConfirmations('counting', access.allowed);
  let operation = 0;
  let settingsRevision = 0;
  return {
    id: 'counting',
    intents: [GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
    async stop() { ++operation; await Promise.all([replies.stop(), resets.stop()]); },
    register(registrar) {
      replies.register(registrar);
      resets.register(registrar);
      registrar.command({
        data: new SlashCommandBuilder().setName('counting').setDescription(messages.counting.description)
          .setDefaultMemberPermissions(access.defaultMemberPermissions)
          .addSubcommand((sub) => sub.setName('setup').setDescription(messages.games.setupDescription)
            .addChannelOption((option) => option.setName('channel').setDescription(messages.counting.channelOption)
              .addChannelTypes(ChannelType.GuildText).setRequired(true)))
          .addSubcommand((sub) => sub.setName('status').setDescription(messages.games.statusDescription))
          .addSubcommand((sub) => sub.setName('reset').setDescription(messages.counting.resetDescription)),
        ...access.command,
        defer: 'ephemeral',
        async execute(interaction, context) {
          const action = interaction.options.getSubcommand();
          if (action === 'setup') {
            const revision = ++operation;
            const selected = interaction.options.getChannel('channel', true);
            const channel = await textChannel(selected.id, context, gamePermissions);
            if (revision !== operation) throw new UserError(messages.common.canceled);
            if (database.prepare('SELECT 1 FROM word_chain_game WHERE channel_id = ?').get(channel.id)) throw new UserError(messages.counting.channelConflict);
            game.setChannel(channel.id);
            ++settingsRevision;
            await replyCommitted(interaction, context, messages.common.channelSelected(channel.id));
          } else if (action === 'reset') {
            const revision = settingsRevision;
            await resets.ask(interaction, context, messages.counting.resetPrompt, (button) => {
              game.reset(button.id);
              ++operation;
              context.logger.info(messages.logs.countingReset(button.user.id, button.id));
              return messages.counting.resetDone;
            }, () => revision === settingsRevision);
          } else {
            const state = game.state();
            await interaction.editReply(messages.counting.status({ channelId: state.channel_id,
              lastNumber: state.last_number, nextNumber: (BigInt(state.last_number) + 1n).toString() }));
          }
        },
      });
      registrar.on(Events.MessageCreate, async (context, message) => {
        if (message.guildId !== context.guildId || message.system) return;
        if (isOffTopic(message, context.client.user?.id)) {
          if (game.state().channel_id === message.channelId) await replies.stray(message, context.signal, context.logger);
          return;
        }
        if (message.author.bot || message.webhookId) return;
        const result = game.play({ channelId: message.channelId, userId: message.author.id, messageId: message.id, content: message.content });
        if (result.kind === 'ignored') return;
        // Register committed moves for reaction recovery independently of text capacity.
        const reaction = replies.react(message, result.kind === 'accepted' ? messages.games.reactions.accepted : messages.games.reactions.rejected,
          context, messages.logs.countingReactionFailed);
        if (result.kind === 'rejected') replies.discard(message, context.logger);
        const response = result.kind === 'rejected' ? replies.respond(context.signal, async () => {
          const content = result.reason === 'turn' ? messages.games.waitTurn : messages.counting.expected(result.expected);
          try { await replies.send(message, content, context.logger); }
          catch (error) { context.logger.warn(messages.logs.countingReplyFailed, error); }
        }, context.logger) : Promise.resolve();
        await Promise.all([reaction, response]);
      });
    },
  };
}
