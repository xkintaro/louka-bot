import { AttachmentBuilder, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import type { BotModule } from '../../core/contracts.js';
import { messages } from '../../messages.js';
import type { SqliteStore } from '../../storage/database.js';
import { GameStatsService } from '../game-stats.js';
import { renderProfile } from './render.js';
import { avatar, cardWork, warmCards } from '../card-assets.js';

export function createProfileModule(database: SqliteStore): BotModule {
  const stats = new GameStatsService(database);
  return {
    id: 'profile',
    async start() { await warmCards('profile'); },
    register(registrar) {
      registrar.command({
        data: new SlashCommandBuilder().setName('profile').setDescription(messages.profile.description)
          .addUserOption((option) => option.setName('user').setDescription(messages.common.userOption)),
        botPermissions: PermissionFlagsBits.AttachFiles,
        defer: 'public',
        async execute(interaction, context) {
          await cardWork.run(context.signal, async () => {
            const user = interaction.options.getUser('user') ?? interaction.user;
            const imageBytes = await avatar(user.displayAvatarURL({ extension: 'png', forceStatic: true, size: 512 }), context, messages.profile.avatarFailed);
            context.signal.throwIfAborted();
            const image = await renderProfile({ name: user.globalName ?? user.username, avatar: imageBytes, stats: stats.get(user.id) });
            context.signal.throwIfAborted();
            await interaction.editReply({ files: [new AttachmentBuilder(image, { name: 'profile.png' })], allowedMentions: { parse: [] } });
          });
        },
      });
    },
  };
}
