import { messages } from '../messages.js';
import type { ClientEvents } from 'discord.js';
import type { Command, CommandObserver, ExecutionContext, Registrar, ResetExecution, ResetObserver } from './contracts.js';
import type { TaskGroup } from './tasks.js';
import { eventAllowed } from './scope.js';

export class Registry implements Registrar {
  readonly commands = new Map<string, Command>();
  readonly commandObservers: CommandObserver[] = [];
  private readonly resetObservers: ResetObserver[] = [];
  private sealed = false;
  private readonly bindings: Array<(context: ExecutionContext, tasks: TaskGroup) => () => void> = [];

  command(command: Command): void {
    this.assertOpen();
    const data = command.data.toJSON();
    if (!data.name || !data.description || typeof command.execute !== 'function') throw new Error(messages.errors.invalidCommand);
    if (this.commands.has(data.name)) throw new Error(messages.errors.duplicateCommand(data.name));
    this.commands.set(data.name, command);
  }

  afterCommand(observer: CommandObserver): void {
    this.assertOpen();
    this.commandObservers.push(observer);
  }

  afterReset(observer: ResetObserver): void { this.assertOpen(); this.resetObservers.push(observer); }

  reportReset(context: ExecutionContext, execution: ResetExecution): void {
    for (const observer of this.resetObservers) {
      try { void Promise.resolve(observer(context, execution)).catch(() => context.logger.warn(messages.logs.commandAuditFailed)); }
      catch { context.logger.warn(messages.logs.commandAuditFailed); }
    }
  }

  on<K extends keyof ClientEvents>(
    name: K, handler: (context: ExecutionContext, ...args: ClientEvents[K]) => Promise<void> | void,
    guildId?: (...args: ClientEvents[K]) => string | null,
  ): void {
    this.assertOpen();
    this.bindings.push((context, tasks) => {
      const listener = (...args: ClientEvents[K]) => tasks.run(messages.logs.eventError(String(name)), () => {
        if (guildId ? guildId(...args) === context.guildId : eventAllowed(name, args, context.guildId)) {
          return handler(context, ...args);
        }
      });
      context.client.on(name, listener);
      return () => { context.client.off(name, listener); };
    });
  }

  seal(): void { this.sealed = true; }

  bind(context: ExecutionContext, tasks: TaskGroup): () => void {
    const unbind = this.bindings.map((bind) => bind(context, tasks));
    return () => { for (const remove of unbind) remove(); };
  }

  private assertOpen(): void {
    if (this.sealed) throw new Error(messages.errors.registryClosed);
  }
}
