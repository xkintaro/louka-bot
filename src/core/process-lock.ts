import { createServer } from 'node:net';
import { createHash } from 'node:crypto';
import { messages } from '../messages.js';

/** OS-owned endpoint: released on process death, with no PID file or stale-file deletion. */
export async function acquireProcessLock(identity: string): Promise<() => Promise<void>> {
  const hash = createHash('sha256').update(identity).digest('hex');
  const server = createServer(socket => socket.destroy());
  const options = process.platform === 'win32'
    ? { path: `\\\\.\\pipe\\louka-${hash}` }
    : { host: '127.0.0.1', port: 30000 + parseInt(hash.slice(0, 6), 16) % 20000, exclusive: true };
  await new Promise<void>((resolve, reject) => {
    const error = () => { server.close(); reject(new Error(messages.errors.processLocked)); };
    server.once('error', error);
    server.listen(options, () => { server.off('error', error); resolve(); });
  });
  server.unref();
  let releasing: Promise<void> | undefined;
  return () => releasing ??= new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
