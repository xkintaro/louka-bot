import { messages } from '../../messages.js';
import { SlashCommandBuilder } from 'discord.js';
import type { BotModule } from '../../core/contracts.js';

export function createProfileImagesModule(): BotModule {
  return {
    id: 'profile-images',
    register(registrar) {
      for (const name of ['avatar', 'banner'] as const) {
        registrar.command({
          data: new SlashCommandBuilder().setName(name)
            .setDescription(name === 'avatar' ? messages.profileImages.avatarDescription : messages.profileImages.bannerDescription)
            .addUserOption((option) => option.setName('user').setDescription(messages.common.userOption).setRequired(true)),
          defer: 'public',
          async execute(interaction, context) {
            const selected = interaction.options.getUser('user', true);
            // Banner data is not included in resolved interaction users; force a fresh profile fetch.
            const user = name === 'banner' ? await selected.fetch(true) : selected;
            context.signal.throwIfAborted();
            const url = name === 'avatar' ? user.displayAvatarURL({ size: 4096 }) : user.bannerURL({ size: 4096 });
            await interaction.editReply({ content: url ?? messages.profileImages.noBanner, allowedMentions: { parse: [] } });
          },
        });
      }
    },
  };
}
