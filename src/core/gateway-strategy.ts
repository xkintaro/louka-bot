import type { IShardingStrategy, WebSocketShardDestroyOptions } from '@discordjs/ws';

/** Guard SDK lifecycle boundaries, including work that finishes after Client.destroy(). */
export function abortableGatewayStrategy(strategy: IShardingStrategy, signal: AbortSignal): IShardingStrategy {
  let destruction: Promise<void> = Promise.resolve();

  function destroy(options?: Omit<WebSocketShardDestroyOptions, 'recover'>): Promise<void> {
    // A late spawn needs its own cleanup after any earlier destruction has completed.
    destruction = destruction.catch(() => {}).then(async () => { await strategy.destroy(options); });
    return destruction;
  }

  async function run(action: () => PromiseLike<void> | void): Promise<void> {
    signal.throwIfAborted();
    try { await action(); }
    finally { if (signal.aborted) await destroy(); }
    signal.throwIfAborted();
  }

  return {
    spawn: shardIds => run(() => strategy.spawn(shardIds)),
    connect: () => run(() => strategy.connect()),
    destroy,
    fetchStatus: () => strategy.fetchStatus(),
    // Shutdown handlers may still send a voice-leave payload before the client closes.
    send: (shardId, payload) => strategy.send(shardId, payload),
  };
}
