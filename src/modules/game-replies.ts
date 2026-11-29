import { messages } from '../messages.js';
import { Events, type Message } from 'discord.js';
import type { Logger } from '../core/logger.js';
import { WorkLimit } from '../core/work-limit.js';
import { isTransientNetworkError } from '../core/network-errors.js';
import { UserError } from '../core/contracts.js';
import type { ExecutionContext, Registrar } from '../core/contracts.js';

interface PendingReaction {
  readonly message: Pick<Message, 'react'>;
  readonly emoji: string;
  readonly context: ExecutionContext;
  readonly failure: string;
  readonly expires: number;
  attempts: number;
  running: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

/** Bot, webhook (slash command replies included), attachment, sticker, embed or empty messages are never game moves. */
export function isOffTopic(message: Pick<Message, 'author' | 'webhookId' | 'attachments' | 'stickers' | 'embeds' | 'content'>, selfId: string | undefined): boolean {
  if (message.author.id === selfId) return false;
  return message.author.bot || message.webhookId !== null || message.attachments.size > 0 || message.stickers.size > 0
    || message.embeds.length > 0 || message.content.trim() === '';
}

/** The bot's temporary replies and rejected player moves are deleted; accepted moves stay intact. */
export class GameReplies {
  private readonly timers = new Map<ReturnType<typeof setTimeout>, () => void>();
  private readonly pending = new Set<Promise<void>>();
  private readonly feedback = new WorkLimit(4, 32);
  private sending = 0;
  private readonly reactions = new Map<string, PendingReaction>();
  private readonly reactionWork = new WorkLimit(4, 60);
  private readonly activeReactions = new Set<Promise<void>>();
  private closed = false;

  register(registrar: Registrar): void {
    const resume = () => {
      for (const [key, pending] of this.reactions) if (!pending.running) this.scheduleReaction(key, pending, 0);
    };
    registrar.on(Events.ShardResume, resume);
    registrar.on(Events.ClientReady, resume);
  }

  async react(message: Pick<Message, 'id' | 'channelId' | 'react'>, emoji: string, context: ExecutionContext, failure: string): Promise<void> {
    const key = `${message.channelId}:${message.id}`;
    if (this.closed || context.signal.aborted || this.reactions.has(key)) return;
    if (this.reactions.size >= 64) { context.logger.warn(messages.logs.gameFeedbackBusy); return; }
    const pending: PendingReaction = { message, emoji, context, failure, expires: Date.now() + 300_000, attempts: 0, running: false };
    this.reactions.set(key, pending);
    await this.queueReaction(key, pending);
  }

  private queueReaction(key: string, pending: PendingReaction): Promise<void> {
    pending.running = true;
    const task = this.reactionWork.run(pending.context.signal, () => this.attemptReaction(key, pending))
      .then(completed => { if (completed) this.reactions.delete(key); })
      .catch(() => { this.reactions.delete(key); })
      .finally(() => { pending.running = false; this.activeReactions.delete(task); });
    this.activeReactions.add(task);
    return task;
  }

  /** Keep the map reservation until WorkLimit has released the active slot. */
  private async attemptReaction(key: string, pending: PendingReaction): Promise<boolean> {
    if (this.closed || pending.context.signal.aborted || Date.now() >= pending.expires) {
      return true;
    }
    try {
      await pending.message.react(pending.emoji);
      return true;
    } catch (error) {
      const retry = isTransientNetworkError(error) && !this.closed && !pending.context.signal.aborted && Date.now() < pending.expires;
      // Only safe diagnostics: a Discord REST error may contain the original request payload.
      pending.context.logger.warn(pending.failure, { retry });
      if (retry) {
        this.scheduleReaction(key, pending, Math.min(1000 * 2 ** pending.attempts++, 30_000));
      }
      return !retry;
    }
  }

  private scheduleReaction(key: string, pending: PendingReaction, delay: number): void {
    clearTimeout(pending.timer);
    pending.timer = setTimeout(() => {
      void this.queueReaction(key, pending);
    }, Math.min(delay, Math.max(0, pending.expires - Date.now())));
    pending.timer.unref();
  }

  async respond(signal: AbortSignal, action: () => Promise<void>, logger: Logger): Promise<void> {
    try { await this.feedback.run(signal, action); }
    catch (error) {
      if (!(error instanceof UserError) && !signal.aborted) throw error;
      // Shutdown cancels feedback on purpose; only real capacity limits are worth a warning.
      if (!signal.aborted) logger.warn(messages.logs.gameFeedbackBusy);
    }
  }

  async send(message: Pick<Message, 'reply'>, content: string, logger: Logger): Promise<void> {
    if (this.timers.size + this.pending.size + this.sending >= 256) { logger.warn(messages.logs.gameFeedbackBusy); return; }
    ++this.sending;
    const reply = await message.reply({ content, allowedMentions: { parse: [], repliedUser: false } }).finally(() => { --this.sending; });
    this.removeLater(reply, 5_000, messages.logs.gameReplyDeleteFailed, logger);
  }

  /** A rejected player move disappears from the game channel after ten seconds. */
  discard(message: Pick<Message, 'delete'>, logger: Logger, delay = 10_000): void {
    if (this.closed || this.timers.size + this.pending.size + this.sending >= 256) { logger.warn(messages.logs.gameFeedbackBusy); return; }
    this.removeLater(message, delay, messages.logs.gameMessageDeleteFailed, logger);
  }

  /** Anything in a game channel that is not a game move: warn, then remove the warning and the message after five seconds. */
  async stray(message: Pick<Message, 'reply' | 'delete'>, signal: AbortSignal, logger: Logger): Promise<void> {
    this.discard(message, logger, 5_000);
    await this.respond(signal, async () => {
      try { await this.send(message, messages.games.offTopic, logger); }
      catch (error) { logger.warn(messages.logs.gameReplyFailed, error); }
    }, logger);
  }

  private removeLater(target: Pick<Message, 'delete'>, delay: number, failure: string, logger: Logger): void {
    const remove = () => {
      this.timers.delete(timer);
      const deletion = Promise.resolve().then(() => target.delete()).then(() => {}, (error: unknown) => {
        // Already deleted messages need no further action.
        if (!(error && typeof error === 'object' && 'code' in error && error.code === 10008)) {
          logger.warn(failure, error);
        }
      }).finally(() => { this.pending.delete(deletion); });
      this.pending.add(deletion);
    };
    const timer = setTimeout(remove, delay);
    timer.unref();
    this.timers.set(timer, remove);
  }

  async stop(): Promise<void> {
    this.closed = true;
    for (const pending of this.reactions.values()) clearTimeout(pending.timer);
    this.reactions.clear();
    await Promise.allSettled([...this.activeReactions]);
    // Short-lived replies and rejected moves are removed now instead of being left behind by cancelled timers.
    for (const [timer, remove] of [...this.timers]) { clearTimeout(timer); remove(); }
    this.timers.clear();
    await Promise.allSettled([...this.pending]);
  }
}
