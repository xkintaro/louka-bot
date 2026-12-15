import { messages } from '../../messages.js';
import { randomInt } from 'node:crypto';
import { AttachmentBuilder, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import type { BotModule } from '../../core/contracts.js';
import { renderShip } from './render.js';
import { avatar, cardWork, warmCards } from '../card-assets.js';
import { shipPair } from '../../config.js';

/** Configured pairs always get 100; everyone else gets a fresh random score. */
export function shipScore(first: string, second: string, perfectPairs: ReadonlySet<string>, random = () => randomInt(101)): number {
  return perfectPairs.has(shipPair(first, second)) ? 100 : random();
}

export function createShipModule(perfectPairs: ReadonlySet<string> = new Set()): BotModule {
  return {
    id: 'ship',
    async start() { await warmCards('ship'); },
    register(registrar) {
      registrar.command({
        data: new SlashCommandBuilder().setName('ship').setDescription(messages.ship.description)
          .addUserOption((option) => option.setName('user').setDescription(messages.common.userOption).setRequired(true)),
        botPermissions: PermissionFlagsBits.AttachFiles,
        defer: 'public',
        async execute(interaction, context) {
          await cardWork.run(context.signal, async () => {
            const target = interaction.options.getUser('user', true);
            const users = [interaction.user, target] as const;
            const requests = new Map<string, Promise<Buffer>>();
            const results = await Promise.allSettled(users.map(user => {
              let request = requests.get(user.id);
              if (!request) {
                request = avatar(user.displayAvatarURL({ extension: 'png', forceStatic: true, size: 512 }), context, messages.ship.avatarFailed);
                requests.set(user.id, request);
              }
              return request;
            }));
            // Hold the admission slot until both requests settle, even if one fails early.
            const avatars = results.map(result => { if (result.status === 'rejected') throw result.reason; return result.value; });
            context.signal.throwIfAborted();
            const score = shipScore(interaction.user.id, target.id, perfectPairs);
            const image = await renderShip(
              { name: interaction.user.globalName ?? interaction.user.username, avatar: avatars[0]! },
              { name: target.globalName ?? target.username, avatar: avatars[1]! },
              score,
            );
            context.signal.throwIfAborted();
            await interaction.editReply({
              content: messages.ship.result(interaction.user.id, target.id),
              files: [new AttachmentBuilder(image, { name: 'ship.png' })],
              allowedMentions: { parse: [], users: [...new Set([interaction.user.id, target.id])] },
            });
          });
        },
      });
    },
  };
}
