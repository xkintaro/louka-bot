import { messages } from '../messages.js';
import { randomUUID } from 'node:crypto';
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, Events, MessageFlags, PermissionFlagsBits,
  type ButtonInteraction, type ChatInputCommandInteraction,
} from 'discord.js';
import { UserError, type ExecutionContext, type Registrar, type ResetExecution } from '../core/contracts.js';

interface PendingReset {
  readonly ownerToken: symbol;
  readonly interaction: ChatInputCommandInteraction;
  readonly context: ExecutionContext;
  readonly expiresAt: number;
  readonly action: (button: ButtonInteraction) => string;
  readonly valid: () => boolean;
  timer?: ReturnType<typeof setTimeout>;
}

/** Short-lived, owner-only reset prompts. No destructive work runs in the slash handler. */
export class ResetConfirmations {
  private readonly pending = new Map<string, PendingReset>();
  private readonly owners = new Map<string, symbol>();
  private readonly background = new Set<Promise<void>>();
  private closed = false;
  private revision = 0;
  private registrar?: Registrar;
  constructor(private readonly namespace: string,
    private readonly authorized: (button: ButtonInteraction) => boolean = button => !!button.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {}

  register(registrar: Registrar): void {
    this.registrar = registrar;
    registrar.on(Events.InteractionCreate, async (context, interaction) => {
      if (!interaction.isButton() || !interaction.customId.startsWith(`reset:${this.namespace}:`)) return;
      const key = interaction.customId.slice(0, interaction.customId.lastIndexOf(':'));
      const choice = interaction.customId.slice(interaction.customId.lastIndexOf(':') + 1);
      const session = this.pending.get(key);
      if (!session || Date.now() >= session.expiresAt || this.closed || context.signal.aborted) {
        if (session) await this.finish(key, messages.common.expired, 'expired');
        await interaction.reply({ content: messages.reset.invalid, flags: MessageFlags.Ephemeral });
        return;
      }
      if (choice !== 'confirm' && choice !== 'cancel') {
        await interaction.reply({ content: messages.reset.invalid, flags: MessageFlags.Ephemeral }); return;
      }
      if (interaction.user.id !== session.interaction.user.id || interaction.guildId !== session.interaction.guildId) {
        await interaction.reply({ content: messages.reset.wrongOwner, flags: MessageFlags.Ephemeral });
        return;
      }
      // Consume before acknowledging, so double clicks cannot execute twice.
      const revision = this.revision;
      this.remove(key);
      try { await interaction.deferUpdate(); }
      catch (error) { this.report(session, 'failed', messages.common.operationFailed, interaction.id); throw error; }
      let content: string = messages.common.canceled;
      let outcome: ResetExecution['outcome'] = 'canceled';
      if (choice === 'confirm') {
        if (!this.authorized(interaction)) { content = messages.common.permissionDenied; outcome = 'rejected'; }
        else if (context.signal.aborted || this.closed || revision !== this.revision
          || this.owners.get(session.interaction.user.id) !== session.ownerToken) { content = messages.common.canceled; outcome = 'superseded'; }
        else if (Date.now() >= session.expiresAt) { content = messages.common.expired; outcome = 'expired'; }
        else {
          try {
            if (!session.valid()) { content = messages.reset.settingsChanged; outcome = 'superseded'; }
            else {
              content = session.action(interaction);
              outcome = 'confirmed';
              ++this.revision;
              // Other pending or concurrently acknowledged prompts cannot reset fresh progress afterwards.
              for (const other of [...this.pending.keys()]) this.track(this.finish(other, messages.common.canceled, 'superseded'));
            }
          } catch (error) {
            if (!(error instanceof UserError)) context.logger.error(messages.logs.resetFailed, error);
            content = error instanceof UserError ? error.message : messages.common.operationFailed;
            outcome = 'failed';
          }
        }
      }
      this.report(session, outcome, ['rejected', 'failed', 'superseded'].includes(outcome) ? content : undefined, interaction.id);
      await interaction.editReply({ content, components: [], allowedMentions: { parse: [] } });
    });
  }

  async ask(interaction: ChatInputCommandInteraction, context: ExecutionContext, content: string,
    action: (button: ButtonInteraction) => string, valid: () => boolean = () => true): Promise<void> {
    context.signal.throwIfAborted();
    if (this.closed) throw new UserError(messages.common.shuttingDown);
    // Reserve synchronously: even a consumed prompt awaiting acknowledgement is superseded.
    const ownerToken = Symbol();
    this.owners.set(interaction.user.id, ownerToken);
    for (const [key, session] of this.pending) {
      if (session.interaction.user.id === interaction.user.id) this.track(this.finish(key, messages.common.canceled, 'superseded'));
    }
    const key = `reset:${this.namespace}:${randomUUID()}`;
    const session: PendingReset = { ownerToken, interaction, context, expiresAt: Date.now() + 30_000, action, valid };
    this.pending.set(key, session);
    session.timer = setTimeout(() => { this.track(this.finish(key, messages.common.expired, 'expired')); }, 30_000);
    session.timer.unref();
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`${key}:confirm`).setLabel(messages.reset.confirmButton).setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`${key}:cancel`).setLabel(messages.reset.cancelButton).setStyle(ButtonStyle.Secondary),
    );
    try { await interaction.editReply({ content, components: [row], allowedMentions: { parse: [] } }); }
    catch (error) { if (this.remove(key)) this.report(session, 'failed', messages.common.operationFailed); throw error; }
  }

  async stop(): Promise<void> {
    this.closed = true;
    await Promise.allSettled([...this.pending.keys()].map((key) => this.finish(key, messages.common.canceled, 'shutdown')));
    await Promise.allSettled([...this.background]);
    this.owners.clear();
  }

  private remove(key: string): PendingReset | undefined {
    const session = this.pending.get(key);
    if (session) clearTimeout(session.timer);
    this.pending.delete(key);
    return session;
  }

  private report(session: PendingReset, outcome: ResetExecution['outcome'], reason?: string, buttonId?: string): void {
    if (this.owners.get(session.interaction.user.id) === session.ownerToken) this.owners.delete(session.interaction.user.id);
    this.registrar?.reportReset(session.context, { interaction: session.interaction, outcome,
      ...(reason ? { reason } : {}), ...(buttonId ? { buttonId } : {}) });
  }

  private async finish(key: string, content: string, outcome: ResetExecution['outcome']): Promise<void> {
    const session = this.remove(key);
    if (!session) return;
    this.report(session, outcome);
    try { await session.interaction.editReply({ content, components: [], allowedMentions: { parse: [] } }); }
    catch (error) { session.context.logger.warn(messages.logs.resetPromptCloseFailed, error); }
  }

  private track(task: Promise<void>): void {
    this.background.add(task);
    void task.finally(() => { this.background.delete(task); });
  }
}
