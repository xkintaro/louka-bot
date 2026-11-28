import {
  DiscordAPIError, PermissionFlagsBits, RESTJSONErrorCodes, SlashCommandBuilder,
  type ChatInputCommandInteraction, type Guild, type GuildMember, type SlashCommandUserOption, type SlashCommandStringOption,
} from 'discord.js';
import { UserError, type BotModule, type CommandResult, type ExecutionContext } from '../../core/contracts.js';
import type { SqliteStore } from '../../storage/database.js';
import { messages } from '../../messages.js';
import { replyCommitted } from '../command-helpers.js';
import { ResetConfirmations } from '../reset-confirmations.js';
import { ModerationCases, type ModerationCase, type NewCase } from './cases.js';
import { content } from '../logging/service.js';

const p = messages.punishments, af = messages.audit.fields;
const MAX_REASON = 300, REPLY_LIMIT = 1900;

const userOption = (option: SlashCommandUserOption) => option.setName('user').setDescription(messages.common.userOption).setRequired(true);
const reasonOption = (required: boolean) => (option: SlashCommandStringOption) =>
  option.setName('reason').setDescription(p.reasonOption).setMaxLength(MAX_REASON).setRequired(required);
const durationChoices = () => p.timeoutChoices.map(choice => ({ name: choice.name, value: choice.value }));

function apiCode(error: unknown): number | undefined {
  return error instanceof DiscordAPIError && typeof error.code === 'number' ? error.code
    : error && typeof error === 'object' && 'code' in error && typeof error.code === 'number' ? error.code : undefined;
}

async function fetchMember(guild: Guild, userId: string): Promise<GuildMember | null> {
  try { return await guild.members.fetch({ user: userId, force: true }); }
  catch (error) {
    const code = apiCode(error);
    if (code === RESTJSONErrorCodes.UnknownMember || code === RESTJSONErrorCodes.UnknownUser) return null;
    throw error;
  }
}

interface Actors { readonly guild: Guild; readonly moderator: GuildMember; readonly me: GuildMember }
async function actors(interaction: ChatInputCommandInteraction, context: ExecutionContext): Promise<Actors> {
  const guild = await context.client.guilds.fetch(context.guildId);
  const [moderator, me] = await Promise.all([guild.members.fetch(interaction.user.id), guild.members.fetchMe()]);
  context.signal.throwIfAborted();
  return { guild, moderator, me };
}

/** Hierarchy rules shared by every action. The bot's own capability is checked per action. */
function assertTarget({ guild, moderator, me }: Actors, targetId: string, target: GuildMember | null): void {
  if (targetId === moderator.id) throw new UserError(p.errors.self);
  if (targetId === me.id) throw new UserError(p.errors.bot);
  if (targetId === guild.ownerId) throw new UserError(p.errors.owner);
  if (target && moderator.id !== guild.ownerId && target.roles.highest.comparePositionTo(moderator.roles.highest) >= 0) {
    throw new UserError(p.errors.higher);
  }
}

function fit(header: string, lines: readonly string[]): string {
  const kept: string[] = [];
  let length = header.length;
  for (const [index, line] of lines.entries()) {
    const more = p.more(lines.length - index);
    if (length + line.length + 1 + more.length + 1 > REPLY_LIMIT) { kept.push(more); break; }
    kept.push(line); length += line.length + 1;
  }
  return [header, ...kept].join('\n');
}

const caseLine = (value: ModerationCase) => p.caseLine({ caseId: value.caseId, kind: value.kind, at: value.createdAt,
  moderatorId: value.moderatorId, reason: value.reason === null ? null : content(value.reason), durationMs: value.durationMs, removed: value.removed });

function summary(title: string, targetId: string, caseId: number | null, reason: string | null, extra: Array<{ name: string; value: string }> = []): CommandResult {
  return { audit: { title, fields: [
    { name: af.target, value: messages.audit.user(targetId) },
    { name: af.case, value: p.caseRef(caseId) },
    { name: af.reason, value: reason ? content(reason) : p.noReason },
    ...extra,
  ] } };
}

export function createPunishmentsModule(database: SqliteStore): BotModule {
  const cases = new ModerationCases(database), busy = new Set<string>(), resets = new ResetConfirmations('warn');
  async function exclusive<T>(userId: string, work: () => Promise<T>): Promise<T> {
    if (busy.has(userId)) throw new UserError(p.errors.busy);
    busy.add(userId);
    try { return await work(); } finally { busy.delete(userId); }
  }
  const auditReason = (interaction: ChatInputCommandInteraction, reason: string | null) => p.auditReason(interaction.user.username, reason);
  /** After a successful Discord action a storage failure must not turn the result into a reported failure. */
  const save = (context: ExecutionContext, input: NewCase): number | null => {
    try { return cases.add(input); }
    catch (error) { context.logger.error(messages.logs.caseSaveFailed, error); return null; }
  };

  return {
    id: 'punishments',
    async stop() { await resets.stop(); },
    register(registrar) {
      resets.register(registrar);

      registrar.command({
        data: new SlashCommandBuilder().setName('warn').setDescription(p.warn.description)
          .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
          .addSubcommand(sub => sub.setName('add').setDescription(p.warn.add).addUserOption(userOption).addStringOption(reasonOption(true)))
          .addSubcommand(sub => sub.setName('list').setDescription(p.warn.list).addUserOption(userOption))
          .addSubcommand(sub => sub.setName('remove').setDescription(p.warn.remove)
            .addIntegerOption(option => option.setName('case').setDescription(p.caseOption).setMinValue(1).setRequired(true))
            .addStringOption(reasonOption(false)))
          .addSubcommand(sub => sub.setName('setup').setDescription(p.warn.setup)
            .addIntegerOption(option => option.setName('count').setDescription(p.thresholdOption).setMinValue(2).setMaxValue(10).setRequired(true))
            .addIntegerOption(option => option.setName('duration').setDescription(p.durationOption).setRequired(true).addChoices(...durationChoices())))
          .addSubcommand(sub => sub.setName('status').setDescription(p.warn.status))
          .addSubcommand(sub => sub.setName('reset').setDescription(p.warn.reset)),
        userPermissions: PermissionFlagsBits.ModerateMembers,
        defer: 'ephemeral',
        async execute(interaction, context) {
          const action = interaction.options.getSubcommand();
          const manager = () => { if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) throw new UserError(messages.common.permissionDenied); };
          if (action === 'status') { await interaction.editReply(p.policy(cases.policy())); return; }
          if (action === 'setup') {
            manager();
            const policy = { threshold: interaction.options.getInteger('count', true), durationMs: interaction.options.getInteger('duration', true) };
            cases.setPolicy(policy);
            await replyCommitted(interaction, context, p.policy(policy));
            return { audit: { title: messages.audit.titles.policyChanged, fields: [
              { name: af.threshold, value: messages.audit.number(policy.threshold) }, { name: af.duration, value: p.duration(policy.durationMs) }] } };
          }
          if (action === 'reset') {
            manager();
            const before = JSON.stringify(cases.policy());
            await resets.ask(interaction, context, p.policyResetPrompt, () => { cases.setPolicy(null); return p.policyResetDone; },
              () => JSON.stringify(cases.policy()) === before);
            return;
          }
          if (action === 'remove') {
            const caseId = interaction.options.getInteger('case', true), reason = interaction.options.getString('reason');
            const found = cases.activeWarning(caseId);
            if (!found) throw new UserError(p.errors.caseNotFound);
            // The same hierarchy as giving the warning: nobody clears their own or a superior's warnings.
            const who = await actors(interaction, context);
            assertTarget(who, found.userId, await fetchMember(who.guild, found.userId));
            const removed = cases.removeWarning(caseId, interaction.user.id, reason);
            if (!removed) throw new UserError(p.errors.caseNotFound);
            await replyCommitted(interaction, context, p.warningRemoved(caseId));
            return summary(messages.audit.titles.warningRemoved, removed.userId, caseId, reason);
          }
          const user = interaction.options.getUser('user', true);
          if (action === 'list') {
            const warnings = cases.activeWarnings(user.id);
            await interaction.editReply({ content: warnings.length ? fit(p.warningSummary(user.id, warnings.length), warnings.map(caseLine)) : p.noWarnings,
              allowedMentions: { parse: [] } });
            return;
          }
          const reason = interaction.options.getString('reason', true);
          return exclusive(user.id, async () => {
            const who = await actors(interaction, context), target = await fetchMember(who.guild, user.id);
            if (!target) throw new UserError(p.errors.notMember);
            assertTarget(who, user.id, target);
            const caseId = cases.add({ kind: 'warn', userId: user.id, moderatorId: interaction.user.id, reason });
            const lines = [p.warned(caseId, user.id)], extra: Array<{ name: string; value: string }> = [];
            const policy = cases.policy(), pending = cases.warningsSinceAutomatic(user.id);
            if (policy && pending >= policy.threshold) {
              let result: string = p.autoFailed;
              const until = target.communicationDisabledUntilTimestamp ?? 0;
              if (until >= Date.now() + policy.durationMs) result = p.autoSkipped;
              else if (target.moderatable) {
                let applied = false;
                try { await target.timeout(policy.durationMs, p.autoReason(pending)); applied = true; }
                catch (error) { context.logger.warn(messages.logs.autoPunishmentFailed, error); }
                if (applied) {
                  const automatic = save(context, { kind: 'timeout', userId: user.id, moderatorId: who.me.id, reason: p.autoReason(pending),
                    durationMs: policy.durationMs, automatic: true });
                  result = p.autoTimedOut(automatic, policy.durationMs);
                }
              }
              lines.push(result);
              extra.push({ name: af.autoPunishment, value: result });
            }
            await replyCommitted(interaction, context, lines.join('\n'));
            return summary(messages.audit.titles.warned, user.id, caseId, reason, extra);
          });
        },
      });

      registrar.command({
        data: new SlashCommandBuilder().setName('timeout').setDescription(p.timeout.description)
          .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
          .addSubcommand(sub => sub.setName('add').setDescription(p.timeout.add).addUserOption(userOption)
            .addIntegerOption(option => option.setName('duration').setDescription(p.durationOption).setRequired(true).addChoices(...durationChoices()))
            .addStringOption(reasonOption(true)))
          .addSubcommand(sub => sub.setName('remove').setDescription(p.timeout.remove).addUserOption(userOption).addStringOption(reasonOption(false))),
        userPermissions: PermissionFlagsBits.ModerateMembers,
        botPermissions: PermissionFlagsBits.ModerateMembers,
        defer: 'ephemeral',
        async execute(interaction, context) {
          const action = interaction.options.getSubcommand(), user = interaction.options.getUser('user', true);
          const reason = interaction.options.getString('reason', action === 'add');
          return exclusive(user.id, async () => {
            const who = await actors(interaction, context), target = await fetchMember(who.guild, user.id);
            if (!target) throw new UserError(p.errors.notMember);
            assertTarget(who, user.id, target);
            if (target.permissions.has(PermissionFlagsBits.Administrator)) throw new UserError(p.errors.administrator);
            if (!target.moderatable) throw new UserError(p.errors.botHigher);
            if (action === 'add') {
              const durationMs = interaction.options.getInteger('duration', true);
              await target.timeout(durationMs, auditReason(interaction, reason));
              const caseId = save(context, { kind: 'timeout', userId: user.id, moderatorId: interaction.user.id, reason, durationMs });
              await replyCommitted(interaction, context, p.timedOut(caseId, user.id, durationMs));
              return summary(messages.audit.titles.timedOut, user.id, caseId, reason, [{ name: af.duration, value: p.duration(durationMs) }]);
            }
            if (!target.isCommunicationDisabled()) throw new UserError(p.errors.notTimedOut);
            await target.timeout(null, auditReason(interaction, reason));
            const caseId = save(context, { kind: 'untimeout', userId: user.id, moderatorId: interaction.user.id, reason });
            await replyCommitted(interaction, context, p.timeoutRemoved(caseId, user.id));
            return summary(messages.audit.titles.timeoutRemoved, user.id, caseId, reason);
          });
        },
      });

      registrar.command({
        data: new SlashCommandBuilder().setName('kick').setDescription(p.kick.description)
          .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
          .addUserOption(userOption).addStringOption(reasonOption(true)),
        userPermissions: PermissionFlagsBits.KickMembers,
        botPermissions: PermissionFlagsBits.KickMembers,
        defer: 'ephemeral',
        async execute(interaction, context) {
          const user = interaction.options.getUser('user', true), reason = interaction.options.getString('reason', true);
          return exclusive(user.id, async () => {
            const who = await actors(interaction, context), target = await fetchMember(who.guild, user.id);
            if (!target) throw new UserError(p.errors.notMember);
            assertTarget(who, user.id, target);
            if (!target.kickable) throw new UserError(p.errors.botHigher);
            await target.kick(auditReason(interaction, reason));
            const caseId = save(context, { kind: 'kick', userId: user.id, moderatorId: interaction.user.id, reason });
            await replyCommitted(interaction, context, p.kicked(caseId, user.id));
            return summary(messages.audit.titles.kicked, user.id, caseId, reason);
          });
        },
      });

      registrar.command({
        data: new SlashCommandBuilder().setName('ban').setDescription(p.ban.description)
          .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
          .addSubcommand(sub => sub.setName('add').setDescription(p.ban.add).addUserOption(userOption).addStringOption(reasonOption(true))
            .addIntegerOption(option => option.setName('delete').setDescription(p.deleteOption)
              .addChoices(...p.deleteChoices.map(choice => ({ name: choice.name, value: choice.value })))))
          .addSubcommand(sub => sub.setName('remove').setDescription(p.ban.remove).addUserOption(userOption).addStringOption(reasonOption(false))),
        userPermissions: PermissionFlagsBits.BanMembers,
        botPermissions: PermissionFlagsBits.BanMembers,
        defer: 'ephemeral',
        async execute(interaction, context) {
          const action = interaction.options.getSubcommand(), user = interaction.options.getUser('user', true);
          const reason = interaction.options.getString('reason', action === 'add');
          return exclusive(user.id, async () => {
            const who = await actors(interaction, context);
            const banned = await who.guild.bans.fetch({ user: user.id, force: true }).then(() => true, (error: unknown) => {
              if (apiCode(error) === RESTJSONErrorCodes.UnknownBan) return false;
              throw error;
            });
            if (action === 'remove') {
              if (!banned) throw new UserError(p.errors.notBanned);
              await who.guild.bans.remove(user.id, auditReason(interaction, reason));
              const caseId = save(context, { kind: 'unban', userId: user.id, moderatorId: interaction.user.id, reason });
              await replyCommitted(interaction, context, p.unbanned(caseId, user.id));
              return summary(messages.audit.titles.unbanned, user.id, caseId, reason);
            }
            if (banned) throw new UserError(p.errors.alreadyBanned);
            const target = await fetchMember(who.guild, user.id);
            assertTarget(who, user.id, target);
            if (target && !target.bannable) throw new UserError(p.errors.botHigher);
            const deleteMessageSeconds = interaction.options.getInteger('delete') ?? 0;
            await who.guild.bans.create(user.id, { reason: auditReason(interaction, reason), deleteMessageSeconds });
            const caseId = save(context, { kind: 'ban', userId: user.id, moderatorId: interaction.user.id, reason });
            await replyCommitted(interaction, context, p.banned(caseId, user.id));
            const deleted = p.deleteChoices.find(choice => choice.value === deleteMessageSeconds)?.name ?? p.duration(deleteMessageSeconds * 1000);
            return summary(messages.audit.titles.banned, user.id, caseId, reason, [{ name: af.deletedHistory, value: deleted }]);
          });
        },
      });

      registrar.command({
        data: new SlashCommandBuilder().setName('history').setDescription(p.history.description)
          .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers).addUserOption(userOption),
        userPermissions: PermissionFlagsBits.ModerateMembers,
        defer: 'ephemeral',
        async execute(interaction) {
          const user = interaction.options.getUser('user', true), all = cases.history(user.id);
          if (!all.length) { await interaction.editReply(p.noHistory); return; }
          const counts = { warn: 0, timeout: 0, untimeout: 0, kick: 0, ban: 0, unban: 0 };
          for (const value of all) if (!(value.kind === 'warn' && value.removed)) ++counts[value.kind];
          await interaction.editReply({ content: fit(p.historySummary(user.id, counts), all.map(caseLine)), allowedMentions: { parse: [] } });
        },
      });
    },
  };
}
