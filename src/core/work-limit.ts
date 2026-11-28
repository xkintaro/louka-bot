import { UserError } from './contracts.js';
import { messages } from '../messages.js';

/** Admission is synchronous; queued work has not started network or native allocations. */
export class WorkLimit {
  private active = 0;
  private readonly waiting: Array<() => void> = [];
  constructor(private readonly concurrency: number, private readonly capacity: number) {}

  async run<T>(signal: AbortSignal, action: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    if (this.active >= this.concurrency) {
      if (this.waiting.length >= this.capacity) throw new UserError(messages.common.busy);
      await new Promise<void>((resolve, reject) => {
        const ready = () => { signal.removeEventListener('abort', abort); resolve(); };
        const abort = () => {
          const index = this.waiting.indexOf(ready);
          if (index >= 0) this.waiting.splice(index, 1);
          signal.removeEventListener('abort', abort); reject(signal.reason);
        };
        this.waiting.push(ready);
        signal.addEventListener('abort', abort, { once: true });
      });
    } else ++this.active;
    try { signal.throwIfAborted(); return await action(); }
    finally {
      const next = this.waiting.shift();
      if (next) next(); else --this.active;
    }
  }
}
