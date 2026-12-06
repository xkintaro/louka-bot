import { createCanvas, loadImage, type Canvas } from '@napi-rs/canvas';
import { fileURLToPath } from 'node:url';
import { download } from '../core/download.js';
import { WorkLimit } from '../core/work-limit.js';
import type { ExecutionContext } from '../core/contracts.js';

export const cardWork = new WorkLimit(2, 8);
const backgrounds = new Map<Card, Promise<Canvas>>();

/** Each card has its own background image, so either can be replaced without touching the other. */
const cards = {
  ship: { file: 'ship/ship-bg.jpg', width: 900, height: 450, blur: 8 },
  profile: { file: 'profile/profile-bg.jpg', width: 1000, height: 500, blur: 12 },
} as const;
export type Card = keyof typeof cards;

export function cardBackground(card: Card): Promise<Canvas> {
  let pending = backgrounds.get(card);
  if (!pending) {
    const { file, width, height, blur } = cards[card];
    pending = (async () => {
      const image = await loadImage(fileURLToPath(new URL(`../../assets/${file}`, import.meta.url)));
      const canvas = createCanvas(width, height), ctx = canvas.getContext('2d');
      const scale = Math.max((width + 48) / image.width, (height + 48) / image.height);
      ctx.filter = `blur(${blur}px)`;
      ctx.drawImage(image, (width - image.width * scale) / 2, (height - image.height * scale) / 2,
        image.width * scale, image.height * scale);
      return canvas;
    })();
    backgrounds.set(card, pending);
    void pending.catch(() => { backgrounds.delete(card); });
  }
  return pending;
}

/** Runs before Discord login, so font/native initialization cannot delay the first interaction. */
export async function warmCards(card: Card): Promise<void> {
  await cardBackground(card);
  const ctx = createCanvas(8, 8).getContext('2d');
  ctx.font = 'bold 16px "Segoe UI", Arial, sans-serif';
  ctx.measureText('Aa');
}

export function avatar(url: string, context: ExecutionContext, failure: string): Promise<Buffer> {
  return download(url, AbortSignal.any([context.signal, AbortSignal.timeout(10_000)]), 4_194_304, failure);
}
