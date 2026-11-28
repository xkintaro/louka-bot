import { messages } from '../../messages.js';
import type { Logger } from '../../core/logger.js';

function pause(ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    timer.unref();
    function abort() { clearTimeout(timer); signal.removeEventListener('abort', abort); reject(signal.reason); }
    signal.addEventListener('abort', abort, { once: true });
  });
}

export interface VoiceTransport {
  connect(channelId: string, signal: AbortSignal): Promise<void>;
  connected(channelId: string): boolean;
  disconnect(): void;
}

/** Owns one serial worker. Reconfiguration cancels old work before starting new work. */
export class VoiceIdleController {
  private generation = new AbortController();
  private task: Promise<void> = Promise.resolve();
  private wake: AbortController | undefined;
  private stopped = false;

  constructor(private readonly transport: VoiceTransport, private readonly logger: Logger,
    private readonly signal: AbortSignal) {}

  configure(channelId: string | null): void {
    if (this.stopped || this.signal.aborted) return;
    this.generation.abort();
    const generation = this.generation = new AbortController();
    this.transport.disconnect();
    const previous = this.task;
    this.task = previous.catch(() => {}).then(async () => {
      const signal = AbortSignal.any([this.signal, generation.signal]);
      if (channelId && !signal.aborted) await this.maintain(channelId, signal);
    }).catch((error: unknown) => {
      if (!this.signal.aborted && !generation.signal.aborted) this.logger.error(messages.logs.automaticVoiceError, error);
    });
  }

  changed(): void {
    // Only shorten the healthy polling wait; repeated events cannot bypass backoff.
    this.wake?.abort();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.generation.abort();
    this.transport.disconnect();
    await this.task;
  }

  private async maintain(channelId: string, signal: AbortSignal): Promise<void> {
    let failures = 0;
    while (!signal.aborted) {
      try {
        if (!this.transport.connected(channelId)) await this.transport.connect(channelId, signal);
        signal.throwIfAborted();
        failures = 0;
        const wake = this.wake = new AbortController();
        try { await pause(30_000, AbortSignal.any([signal, wake.signal])); }
        catch (error) { if (!wake.signal.aborted) throw error; }
        finally { if (this.wake === wake) this.wake = undefined; }
        if (wake.signal.aborted) await pause(5_000, signal);
      } catch (error) {
        if (signal.aborted) return;
        // A deleted channel cannot come back; retrying would only repeat the warning until the next setup.
        if (error && typeof error === 'object' && 'code' in error && error.code === 10003) {
          this.logger.warn(messages.logs.voiceChannelMissing, error); return;
        }
        const waitMs = Math.min(5_000 * 2 ** Math.min(failures++, 4), 60_000);
        this.logger.warn(messages.logs.voiceRetry(waitMs / 1000), error);
        try { await pause(waitMs, signal); }
        catch { return; }
      }
    }
  }
}
