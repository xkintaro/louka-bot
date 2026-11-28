import type { Attachment, Message } from 'discord.js';
import { UserError, type ExecutionContext } from '../../core/contracts.js';
import { download } from '../../core/download.js';
import { WorkLimit } from '../../core/work-limit.js';
import { messages } from '../../messages.js';
import { LOG_TEXT_FILE, MAX_TEXT_BYTES, safeCdnUrl } from './format.js';

async function downloadText(attachment: Attachment, context: ExecutionContext): Promise<string> {
  if (attachment.size > MAX_TEXT_BYTES || !safeCdnUrl(attachment.url)) throw new UserError(messages.audit.logUnavailable);
  return (await download(attachment.url, AbortSignal.any([context.signal, AbortSignal.timeout(10_000)]), MAX_TEXT_BYTES, messages.audit.logUnavailable)).toString('utf8');
}

export class LogTextCache {
  private readonly entries = new Map<string, { text: string; bytes: number; expires: number }>();
  private bytes = 0;
  private readonly pending = new Map<string, Promise<string>>();
  private readonly work = new WorkLimit(4, 12);
  load(key: string, action: () => Promise<string>, signal: AbortSignal = new AbortController().signal): Promise<string> {
    const existing = this.pending.get(key);
    if (existing) return existing;
    if (this.pending.size >= 16) return Promise.reject(new UserError(messages.common.busy));
    const task = this.work.run(signal, action).then(text => { this.set(key, text); return text; }).finally(() => { this.pending.delete(key); });
    this.pending.set(key, task);
    return task;
  }
  get(key: string): string | undefined {
    const value = this.entries.get(key);
    if (!value) return undefined;
    if (value.expires <= Date.now()) { this.remove(key); return undefined; }
    return value.text;
  }
  set(key: string, text: string): void {
    this.remove(key);
    const bytes = Buffer.byteLength(text);
    if (bytes > MAX_TEXT_BYTES) return;
    for (const [id, value] of this.entries) if (value.expires <= Date.now()) this.remove(id);
    while (this.entries.size >= 32 || this.bytes + bytes > 2_097_152) this.remove(this.entries.keys().next().value!);
    this.entries.set(key, { text, bytes, expires: Date.now() + 60_000 }); this.bytes += bytes;
  }
  private remove(key: string): void {
    const value = this.entries.get(key);
    if (value) this.bytes -= value.bytes;
    this.entries.delete(key);
  }
}

export async function readLog(message: Message, context: ExecutionContext, cache: LogTextCache): Promise<string> {
  const attachment = message.attachments.find(file => file.name === LOG_TEXT_FILE);
  if (!attachment) return message.embeds[0]?.description ?? '';
  const url = safeCdnUrl(attachment.url);
  if (!url || attachment.size > MAX_TEXT_BYTES) throw new UserError(messages.audit.logUnavailable);
  const key = `${message.id}:${attachment.id}:${url.pathname}:${attachment.size}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  return cache.load(key, async () => {
    let text: string;
    try { text = await downloadText(attachment, context); }
    catch {
      context.signal.throwIfAborted();
      // Fetching the bot's own log message refreshes expiring signed CDN URLs.
      const refreshed = await message.fetch();
      const fresh = refreshed.attachments.find(file => file.name === LOG_TEXT_FILE);
      if (!fresh) throw new UserError(messages.audit.logUnavailable);
      text = await downloadText(fresh, context);
    }
    return text;
  }, context.signal);
}
