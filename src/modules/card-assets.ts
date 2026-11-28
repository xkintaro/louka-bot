import { createCanvas, loadImage, type Canvas } from '@napi-rs/canvas';
import { fileURLToPath } from 'node:url';
import { download } from '../core/download.js';
import { WorkLimit } from '../core/work-limit.js';
import type { ExecutionContext } from '../core/contracts.js';

export const cardWork = new WorkLimit(2, 8);
const backgrounds = new Map<string, Promise<Canvas>>();

export function cardBackground(width: number, height: number, blur: number): Promise<Canvas> {
  const key = `${width}:${height}:${blur}`;
  let pending = backgrounds.get(key);
  if (!pending) {
    pending = (async () => {
      const image = await loadImage(fileURLToPath(new URL('../../assets/ship/ship-bg.jpg', import.meta.url)));
      const canvas = createCanvas(width, height), ctx = canvas.getContext('2d');
      const scale = Math.max((width + 48) / image.width, (height + 48) / image.height);
      ctx.filter = `blur(${blur}px)`;
      ctx.drawImage(image, (width - image.width * scale) / 2, (height - image.height * scale) / 2,
        image.width * scale, image.height * scale);
      return canvas;
    })();
    backgrounds.set(key, pending);
    void pending.catch(() => { backgrounds.delete(key); });
  }
  return pending;
}

/** Runs before Discord login, so font/native initialization cannot delay the first interaction. */
export async function warmCards(): Promise<void> {
  await Promise.all([cardBackground(900, 450, 8), cardBackground(1000, 500, 12)]);
  const ctx = createCanvas(8, 8).getContext('2d');
  ctx.font = 'bold 16px "Segoe UI", Arial, sans-serif';
  ctx.measureText('Aa');
}

export function avatar(url: string, context: ExecutionContext, failure: string): Promise<Buffer> {
  return download(url, AbortSignal.any([context.signal, AbortSignal.timeout(10_000)]), 4_194_304, failure);
}
