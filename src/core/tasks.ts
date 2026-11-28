import type { Logger } from './logger.js';

/** Tracks asynchronous handlers so resources are not closed underneath active work. */
export class TaskGroup {
  private accepting = true;
  private readonly tasks = new Set<Promise<void>>();
  constructor(private readonly logger: Logger) {}
  get size(): number { return this.tasks.size; }

  run(label: string, action: () => Promise<void> | void): void {
    if (!this.accepting) return;
    const task = Promise.resolve().then(action).catch((error: unknown) => {
      this.logger.error(label, error);
    }).finally(() => { this.tasks.delete(task); });
    this.tasks.add(task);
  }

  close(): void { this.accepting = false; }

  async drain(): Promise<void> { await Promise.allSettled([...this.tasks]); }
}
