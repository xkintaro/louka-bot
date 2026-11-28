import { messages } from '../../messages.js';
import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import type { BotModule } from '../../core/contracts.js';

export function createUtilityModule(): BotModule {
  return {
    id: 'utility',
    register(registrar) {
      registrar.command({
        data: new SlashCommandBuilder().setName('ping').setDescription(messages.utility.pingDescription),
        async execute(interaction, context) {
          const started = performance.now();
          await interaction.deferReply({ flags: MessageFlags.Ephemeral });
          const responseMs = Math.max(0, Math.round(performance.now() - started));
          context.signal.throwIfAborted();
          const heartbeatMs = context.client.ws.ping;
          await interaction.editReply({ content: messages.utility.ping({ responseMs, heartbeatMs }), allowedMentions: { parse: [] } });
        },
      });
    },
  };
}
