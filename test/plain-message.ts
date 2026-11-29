import { Collection } from 'discord.js';

/** Fields every real Discord message has; partial test messages spread these first. */
export const plainMessage = { webhookId: null, attachments: new Collection(), stickers: new Collection(), embeds: [] as unknown[] };
