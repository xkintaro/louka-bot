import { createCanvas, loadImage, type SKRSContext2D } from '@napi-rs/canvas';
import { cardBackground } from '../card-assets.js';
import { messages } from '../../messages.js';
import type { GameStats } from '../game-stats.js';

export interface ProfileCard {
  readonly name: string;
  readonly avatar: Buffer;
  readonly stats: GameStats;
}

/** Presentation only: changing this layout does not change stored totals. */
export async function renderProfile(profile: ProfileCard): Promise<Buffer> {
  const [background, avatar] = await Promise.all([
    cardBackground(1000, 500, 12),
    loadImage(profile.avatar),
  ]);
  const canvas = createCanvas(1000, 500);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#472a3d'; ctx.fillRect(0, 0, 1000, 500);
  ctx.drawImage(background, 0, 0);
  ctx.fillStyle = 'rgba(40, 15, 32, 0.55)'; ctx.fillRect(0, 0, 1000, 500);
  panel(ctx, 28, 54, 944, 398, 'rgba(47, 24, 41, 0.72)', 28);

  ctx.save();
  ctx.beginPath(); ctx.arc(201, 221, 125, 0, Math.PI * 2); ctx.clip();
  const side = Math.min(avatar.width, avatar.height);
  ctx.drawImage(avatar, (avatar.width - side) / 2, (avatar.height - side) / 2, side, side, 76, 96, 250, 250);
  ctx.restore();
  ctx.beginPath(); ctx.arc(201, 221, 125, 0, Math.PI * 2);
  ctx.strokeStyle = '#f6b6d0'; ctx.lineWidth = 5; ctx.stroke();
  text(ctx, profile.name, 201, 390, 292, 36, '#fff');

  ctx.beginPath(); ctx.moveTo(371, 86); ctx.lineTo(371, 421);
  ctx.strokeStyle = 'rgba(244, 175, 203, 0.35)'; ctx.lineWidth = 2; ctx.stroke();
  metric(ctx, 85, messages.profile.countingTitle, messages.profile.countingLabel, profile.stats.countingMoves);
  metric(ctx, 267, messages.profile.wordChainTitle, messages.profile.wordChainLabel, profile.stats.wordChainMoves);
  return canvas.encode('png');
}

function panel(ctx: SKRSContext2D, x: number, y: number, width: number, height: number, fill: string, radius: number) {
  ctx.beginPath(); ctx.roundRect(x, y, width, height, radius);
  ctx.fillStyle = fill; ctx.fill();
  ctx.strokeStyle = 'rgba(247, 190, 214, 0.23)'; ctx.lineWidth = 1; ctx.stroke();
}

function metric(ctx: SKRSContext2D, y: number, title: string, label: string, total: number) {
  panel(ctx, 406, y, 532, 154, 'rgba(28, 13, 24, 0.48)', 20);
  text(ctx, title, 435, y + 33, 470, 27, '#fff', 'left');
  text(ctx, label, 435, y + 84, 260, 20, '#e4becf', 'left');
  text(ctx, messages.profile.total(total), 907, y + 105, 202, 44, '#fff', 'right');
}

function text(ctx: SKRSContext2D, value: string, x: number, y: number, width: number, size: number,
  color: string, align: 'left' | 'center' | 'right' = 'center') {
  value = value.replace(/[\r\n\t\u202a-\u202e\u2066-\u2069]/gu, '');
  ctx.font = `bold ${size}px "Segoe UI", Arial, sans-serif`;
  while (ctx.measureText(value).width > width && size > 16) ctx.font = `bold ${--size}px "Segoe UI", Arial, sans-serif`;
  if (ctx.measureText(value).width > width) {
    const characters = Array.from(value);
    while (characters.length && ctx.measureText(`${characters.join('')}…`).width > width) characters.pop();
    value = `${characters.join('')}…`;
  }
  ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.fillText(value, x, y);
}
