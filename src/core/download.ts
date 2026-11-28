import { UserError } from './contracts.js';

/** Bound both declared and streamed bytes. Callers validate their URL source. */
export async function download(url: string, signal: AbortSignal, maxBytes: number, failure: string): Promise<Buffer> {
  const response = await fetch(url, { signal, redirect: 'error' });
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw new UserError(failure);
  }
  const reader = response.body.getReader(), buffers: Uint8Array[] = [];
  let bytes = 0;
  try {
    const length = response.headers.get('content-length');
    if (length && Number(length) > maxBytes) throw new UserError(failure);
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new UserError(failure);
      buffers.push(value);
    }
    return Buffer.concat(buffers);
  } finally { await reader.cancel().catch(() => {}); }
}
