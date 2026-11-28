import { Events, type ButtonInteraction } from 'discord.js';
import type { ExecutionContext } from '../src/core/contracts.js';
import { Registry } from '../src/core/registry.js';
import { TaskGroup } from '../src/core/tasks.js';

export function bindResetButtons(registry: Registry, context: ExecutionContext, replies: unknown[], userId: string) {
  const tasks = new TaskGroup(context.logger);
  const detach = registry.bind(context, tasks);
  async function click(choice: 'confirm' | 'cancel', overrides: Record<string, unknown> = {}) {
    const prompt = [...replies].reverse().find((reply) => reply && typeof reply === 'object' && 'components' in reply
      && Array.isArray(reply.components) && reply.components.length > 0) as { components: Array<{ toJSON(): { components: Array<{ custom_id: string }> } }> };
    if (!prompt) throw new Error('No reset prompt');
    const customId = prompt.components[0]!.toJSON().components[choice === 'confirm' ? 0 : 1]!.custom_id;
    const raw = {
      id: '200', guildId: context.guildId, customId, user: { id: userId },
      memberPermissions: { has: () => true }, isButton: () => true,
      async deferUpdate() {},
      async editReply(data: unknown) { replies.push(data); },
      async reply(data: unknown) { replies.push(data); },
      ...overrides,
    };
    context.client.emit(Events.InteractionCreate, raw as unknown as ButtonInteraction);
    await tasks.drain();
    return raw;
  }
  return { click, detach, tasks };
}
