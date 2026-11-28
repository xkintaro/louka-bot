import { messages } from '../messages.js';
import type { BotModule, ExecutionContext } from './contracts.js';

export function orderModules(modules: readonly BotModule[]): BotModule[] {
  const byId = new Map<string, BotModule>();
  for (const module of modules) {
    if (!/^[a-z][a-z0-9-]*$/.test(module.id) || typeof module.register !== 'function') {
      throw new Error(messages.errors.invalidModule(module.id));
    }
    if (byId.has(module.id)) throw new Error(messages.errors.duplicateModule(module.id));
    byId.set(module.id, module);
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const ordered: BotModule[] = [];
  function visit(id: string) {
    if (visited.has(id)) return;
    if (visiting.has(id)) throw new Error(messages.errors.circularModule(id));
    const module = byId.get(id);
    if (!module) throw new Error(messages.errors.missingModule(id));
    visiting.add(id);
    for (const dependency of module.dependencies ?? []) visit(dependency);
    visiting.delete(id);
    visited.add(id);
    ordered.push(module);
  }
  for (const module of modules) visit(module.id);
  return ordered;
}

export class ModuleLifecycle {
  private readonly started: BotModule[] = [];
  constructor(private readonly modules: readonly BotModule[]) {}

  async start(context: ExecutionContext): Promise<void> {
    for (const module of this.modules) {
      context.signal.throwIfAborted();
      this.started.push(module);
      await module.start?.(context);
    }
  }

  async stop(): Promise<void> {
    const errors: unknown[] = [];
    for (const module of this.started.splice(0).reverse()) {
      try { await module.stop?.(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, messages.errors.modulesStopFailed);
  }
}
