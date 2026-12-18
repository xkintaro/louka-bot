import { messages } from '../../messages.js';
import { ChannelType, Events, GatewayIntentBits, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { UserError, type BotModule } from '../../core/contracts.js';
import type { SqliteStore } from '../../storage/database.js';
import { WordChainService, nextLetter } from './service.js';
import { loadDictionary } from './dictionary.js';
import { GameReplies, isOffTopic } from '../game-replies.js';
import { ResetConfirmations } from '../reset-confirmations.js';
import { gamePermissions, replyCommitted, textChannel } from '../command-helpers.js';

export function createWordChainModule(database: SqliteStore): BotModule {
  const game = new WordChainService(database);
  const replies = new GameReplies();
  const resets = new ResetConfirmations('wordchain');
  let operation = 0;
  let settingsRevision = 0;
  return {
    id: 'word-chain',
    intents: [GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
    async start() { loadDictionary(); },
    async stop() { ++operation; await Promise.all([replies.stop(), resets.stop()]); },
    register(registrar) {
      replies.register(registrar);
      resets.register(registrar);
      registrar.command({
        data: new SlashCommandBuilder().setName('wordchain').setDescription(messages.wordChain.description)
          .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
          .addSubcommand((sub) => sub.setName('setup').setDescription(messages.games.setupDescription)
            .addChannelOption((option) => option.setName('channel').setDescription(messages.wordChain.channelOption)
              .addChannelTypes(ChannelType.GuildText).setRequired(true)))
          .addSubcommand((sub) => sub.setName('status').setDescription(messages.games.statusDescription))
          .addSubcommand((sub) => sub.setName('reset').setDescription(messages.wordChain.resetDescription))
          .addSubcommand((sub) => sub.setName('replies').setDescription(messages.wordChain.repliesDescription)
            .addStringOption((option) => option.setName('state').setDescription(messages.common.stateOption).setRequired(true)
              .addChoices({ name: messages.common.enabled, value: 'on' }, { name: messages.common.disabled, value: 'off' }))),
        userPermissions: PermissionFlagsBits.ManageGuild,
        defer: 'ephemeral',
        async execute(interaction, context) {
          const action = interaction.options.getSubcommand();
          if (action === 'setup') {
            const revision = ++operation;
            const selected = interaction.options.getChannel('channel', true);
            const channel = await textChannel(selected.id, context, gamePermissions);
            if (revision !== operation) throw new UserError(messages.common.canceled);
            if (database.prepare('SELECT 1 FROM counting_game WHERE channel_id = ?').get(channel.id)) throw new UserError(messages.wordChain.channelConflict);
            game.setChannel(channel.id);
            ++settingsRevision;
            await replyCommitted(interaction, context, messages.common.channelSelected(channel.id));
          } else if (action === 'replies') {
            const enabled = interaction.options.getString('state', true) === 'on';
            game.setReplies(enabled);
            await replyCommitted(interaction, context, messages.wordChain.repliesChanged(enabled));
          } else if (action === 'reset') {
            const revision = settingsRevision;
            await resets.ask(interaction, context, messages.wordChain.resetPrompt, (button) => {
              game.reset(button.id);
              ++operation;
              context.logger.info(messages.logs.wordChainReset(button.user.id, button.id));
              return messages.wordChain.resetDone;
            }, () => revision === settingsRevision);
          } else {
            const state = game.state();
            await interaction.editReply(messages.wordChain.status({ channelId: state.channel_id,
              lastWord: state.last_word, nextLetter: nextLetter(state.last_word), totalWords: game.totalWords(), replies: game.replies() }));
          }
        },
      });
      registrar.on(Events.MessageCreate, async (context, message) => {
        if (message.guildId !== context.guildId || message.system) return;
        if (isOffTopic(message, context.client.user?.id)) {
          if (game.state().channel_id !== message.channelId) return;
          // With replies off, off-topic messages are still removed, only without the warning.
          if (game.replies()) await replies.stray(message, context.signal, context.logger);
          else replies.discard(message, context.logger, 5_000);
          return;
        }
        if (message.author.bot || message.webhookId) return;
        const result = game.play({ channelId: message.channelId, userId: message.author.id, messageId: message.id, content: message.content });
        if (result.kind === 'ignored') return;
        // Capture the expected letter before awaiting Discord; later moves may change it.
        const content = result.kind === 'rejected' && game.replies() ? {
          turn: messages.games.waitTurn,
          format: messages.wordChain.invalidFormat,
          dictionary: messages.wordChain.notInDictionary,
          letter: messages.wordChain.letter(nextLetter(game.state().last_word)),
          used: messages.wordChain.alreadyUsed,
        }[result.reason] : null;
        // Register committed moves for reaction recovery independently of text capacity.
        const reaction = replies.react(message, result.kind === 'accepted' ? messages.games.reactions.accepted : messages.games.reactions.rejected,
          context, messages.logs.wordChainReactionFailed);
        if (result.kind === 'rejected') replies.discard(message, context.logger);
        const response = content ? replies.respond(context.signal, async () => {
          try { await replies.send(message, content, context.logger); }
          catch (error) { context.logger.warn(messages.logs.wordChainReplyFailed, error); }
        }, context.logger) : Promise.resolve();
        await Promise.all([reaction, response]);
      });
    },
  };
}
