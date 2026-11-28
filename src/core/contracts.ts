import type {
  AutocompleteInteraction, ChatInputCommandInteraction, Client, ClientEvents, GatewayIntentBits, Partials,
  RESTPostAPIChatInputApplicationCommandsJSONBody,
} from 'discord.js';
import type { Logger } from './logger.js';

// discord.js emits raw dispatches but omits this event from its ClientEvents interface.
declare module 'discord.js' {
  interface ClientEvents {
    raw: [packet: { t: string; d: Record<string, unknown> }, shardId: number];
  }
}

export interface ExecutionContext {
  readonly client: Client;
  readonly guildId: string;
  readonly logger: Logger;
  /** Aborted when shutdown begins. External requests should use this signal. */
  readonly signal: AbortSignal;
}

export interface Command {
  readonly data: { toJSON(): RESTPostAPIChatInputApplicationCommandsJSONBody };
  readonly userPermissions?: bigint;
  readonly botPermissions?: bigint;
  /** Opt-in: commands that open modals must manage their own acknowledgement. */
  readonly defer?: 'public' | 'ephemeral';
  readonly policies?: readonly CommandPolicy[];
  execute(interaction: ChatInputCommandInteraction, context: ExecutionContext): Promise<void | CommandResult>;
  autocomplete?(interaction: AutocompleteInteraction, context: ExecutionContext): Promise<void>;
}

export type CommandPolicy = (
  interaction: ChatInputCommandInteraction, context: ExecutionContext,
) => Promise<void> | void;

export interface CommandExecution {
  readonly interaction: ChatInputCommandInteraction;
  readonly outcome: 'completed' | 'rejected' | 'failed';
  readonly reason?: string;
  readonly summary?: CommandSummary;
}

export interface CommandSummary { readonly title: string; readonly fields: readonly { name: string; value: string }[] }
export interface CommandResult { readonly audit: CommandSummary }
export interface ResetExecution {
  readonly interaction: ChatInputCommandInteraction;
  readonly outcome: 'confirmed' | 'canceled' | 'expired' | 'rejected' | 'failed' | 'superseded' | 'shutdown';
  readonly reason?: string;
  readonly buttonId?: string;
}
export type ResetObserver = (context: ExecutionContext, execution: ResetExecution) => Promise<void> | void;

export type CommandObserver = (context: ExecutionContext, execution: CommandExecution) => Promise<void> | void;

export interface Registrar {
  command(command: Command): void;
  afterCommand(observer: CommandObserver): void;
  afterReset(observer: ResetObserver): void;
  reportReset(context: ExecutionContext, execution: ResetExecution): void;
  on<K extends keyof ClientEvents>(
    name: K, handler: (context: ExecutionContext, ...args: ClientEvents[K]) => Promise<void> | void,
    guildId?: (...args: ClientEvents[K]) => string | null,
  ): void;
}

export interface BotModule {
  readonly id: string;
  readonly intents?: readonly GatewayIntentBits[];
  readonly partials?: readonly Partials[];
  readonly dependencies?: readonly string[];
  /** Registers adapters only; must not open connections or start background work. */
  register(registrar: Registrar): void;
  /** Must tolerate partial initialization; stop is called even if start fails. */
  start?(context: ExecutionContext): Promise<void>;
  stop?(): Promise<void>;
}

/** Expected, safe-to-display rejection, e.g. permissions or a module policy. */
export class UserError extends Error {}
