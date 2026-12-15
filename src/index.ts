import { messages } from './messages.js';
import { createApp } from './app.js';
import { readConfig } from './config.js';
import { createLogger } from './core/logger.js';
import { createModules } from './modules/index.js';

const logger = createLogger([process.env.DISCORD_TOKEN?.trim() ?? '']);
let app: ReturnType<typeof createApp> | undefined;
let stopping = false;
let timeoutMs = 10000;

async function shutdown(code: number, reason: string, error?: unknown): Promise<void> {
  process.exitCode = Math.max(Number(process.exitCode ?? 0), code);
  if (stopping) return;
  stopping = true;
  if (error) logger.error(reason, error); else logger.info(reason);
  const deadline = setTimeout(() => {
    logger.error(messages.logs.shutdownTimeout);
    process.exit(1);
  }, timeoutMs);
  try { await app?.stop(); }
  catch (stopError) { logger.error(messages.logs.shutdownError, stopError); process.exitCode = 1; }
  finally {
    clearTimeout(deadline);
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    process.off('uncaughtException', onFatal);
    process.off('unhandledRejection', onFatal);
  }
}
const onSignal = () => { void shutdown(0, messages.logs.stopping); };
const onFatal = (error: unknown) => { void shutdown(1, messages.logs.fatal, error); };
process.on('SIGINT', onSignal);
process.on('SIGTERM', onSignal);
process.on('uncaughtException', onFatal);
process.on('unhandledRejection', onFatal);

try {
  const config = readConfig();
  timeoutMs = config.shutdownTimeoutMs;
  app = createApp(config, database => createModules(database, config.features, config.shipPairs), logger);
  await app.start();
} catch (error) { await shutdown(1, messages.logs.startupFailed, error); }
