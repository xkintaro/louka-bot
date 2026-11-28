import { messages } from '../messages.js';
import { MessageFlags, type Interaction } from 'discord.js';
import { UserError, type Command, type CommandExecution, type CommandObserver, type ExecutionContext } from './contracts.js';

export function createRouter(commands: ReadonlyMap<string, Command>, context: ExecutionContext, observers: readonly CommandObserver[] = []) {
  return async (interaction: Interaction): Promise<void> => {
    if (!interaction.isChatInputCommand() && !interaction.isAutocomplete()) return;
    if (interaction.guildId !== context.guildId) return;
    const command = commands.get(interaction.commandName);
    let outcome: CommandExecution['outcome'] = 'completed';
    let reason: string | undefined;
    let summary: CommandExecution['summary'];
    try {
      if (interaction.isAutocomplete()) {
        if (command?.autocomplete) {
          await command.autocomplete(interaction, context);
        } else await interaction.respond([]);
        return;
      }
      if (!command) throw new UserError(messages.common.commandUnavailable);
      if (command.userPermissions && !interaction.memberPermissions?.has(command.userPermissions)) throw new UserError(messages.common.permissionDenied);
      if (command.botPermissions && !interaction.appPermissions?.has(command.botPermissions)) throw new UserError(messages.common.botPermissionDenied);
      // Defer before potentially slow policies; modal-opening commands opt out.
      if (command.defer) await interaction.deferReply(command.defer === 'ephemeral' ? { flags: MessageFlags.Ephemeral } : {});
      for (const policy of command.policies ?? []) await policy(interaction, context);
      context.signal.throwIfAborted();
      summary = (await command.execute(interaction, context))?.audit;
    } catch (error) {
      // Work cancelled by shutdown is an expected outcome, not an application error.
      const shutdown = !(error instanceof UserError) && context.signal.aborted;
      outcome = error instanceof UserError ? 'rejected' : 'failed';
      reason = error instanceof UserError ? error.message : shutdown ? messages.common.shuttingDown : messages.common.operationFailed;
      if (!(error instanceof UserError) && !shutdown) context.logger.error(messages.logs.commandError(interaction.commandName, interaction.id), error);
      try {
        if (interaction.isAutocomplete()) {
          if (!interaction.responded) await interaction.respond([]);
        } else {
          const content = reason;
          if (interaction.deferred && !interaction.replied) await interaction.editReply({ content });
          else if (interaction.replied) await interaction.followUp({ content, flags: MessageFlags.Ephemeral });
          else await interaction.reply({ content, flags: MessageFlags.Ephemeral });
        }
      } catch (replyError) {
        context.logger.warn(messages.logs.errorReplyFailed(interaction.id), replyError);
      }
    } finally {
      if (interaction.isChatInputCommand()) {
        for (const observer of observers) {
          try { await observer(context, { interaction, outcome, ...(reason ? { reason } : {}), ...(summary ? { summary } : {}) }); }
          catch {
            // An observer must not change the command result or expose its payload through error logging.
            context.logger.warn(messages.logs.commandAuditFailed);
          }
        }
      }
    }
  };
}
