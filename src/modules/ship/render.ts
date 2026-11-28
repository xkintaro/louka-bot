import { messages } from '../../messages.js';
import { createCanvas, loadImage, type SKRSContext2D } from '@napi-rs/canvas';
import { cardBackground } from '../card-assets.js';

export interface ShipPerson {
  readonly name: string;
  readonly avatar: Buffer;
}

export async function renderShip(left: ShipPerson, right: ShipPerson, score: number): Promise<Buffer> {
  if (!Number.isInteger(score) || score < 0 || score > 100) throw new RangeError(messages.errors.invalidShipScore);
  const [background, first, second] = await Promise.all([
    cardBackground(900, 450, 8),
    loadImage(left.avatar), loadImage(right.avatar),
  ]);
  const canvas = createCanvas(900, 450);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(background, 0, 0);

  for (const [image, x] of [[first, 228], [second, 672]] as const) {
    ctx.save();
    ctx.shadowColor = 'rgba(40, 12, 30, 0.25)';
    ctx.shadowBlur = 7;
    ctx.shadowOffsetY = 3;
    ctx.beginPath(); ctx.arc(x, 220, 164, 0, Math.PI * 2);
    ctx.fillStyle = '#3d2636'; ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.beginPath(); ctx.arc(x, 220, 164, 0, Math.PI * 2); ctx.clip();
    const side = Math.min(image.width, image.height);
    ctx.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, x - 164, 56, 328, 328);
    ctx.restore();
    ctx.save();
    const rim = ctx.createLinearGradient(0, 56, 0, 384);
    rim.addColorStop(0, 'rgba(255, 255, 255, 0.4)');
    rim.addColorStop(1, 'rgba(35, 10, 25, 0.25)');
    ctx.strokeStyle = rim; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(x, 220, 163.25, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  // Draw the heart last so its edges slightly overlap both avatars.
  ctx.save();
  ctx.translate(450, 210);
  ctx.scale(1.18, 1.18);
  ctx.translate(-450, -210);
  ctx.beginPath();
  ctx.moveTo(450, 260);
  ctx.bezierCurveTo(435, 244, 390, 216, 390, 188);
  ctx.bezierCurveTo(390, 158, 428, 150, 450, 177);
  ctx.bezierCurveTo(472, 150, 510, 158, 510, 188);
  ctx.bezierCurveTo(510, 216, 465, 244, 450, 260);
  ctx.closePath();
  ctx.shadowColor = 'rgba(65, 0, 20, 0.28)';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 2;
  const heartFill = ctx.createLinearGradient(420, 158, 475, 260);
  heartFill.addColorStop(0, '#ff4261');
  heartFill.addColorStop(0.45, '#ff173c');
  heartFill.addColorStop(1, '#dc0932');
  ctx.fillStyle = heartFill; ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = 'rgba(135, 0, 25, 0.32)'; ctx.lineWidth = 1; ctx.stroke();
  ctx.clip();
  const sheen = ctx.createRadialGradient(415, 174, 1, 415, 174, 32);
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.2)');
  sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = sheen; ctx.fillRect(385, 150, 90, 75);
  ctx.beginPath();
  ctx.moveTo(400, 186);
  ctx.bezierCurveTo(402, 172, 414, 166, 426, 174);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.38)';
  ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.stroke();
  ctx.restore();

  drawText(ctx, messages.ship.percentage(score), 450, 305, 130, 44);
  drawText(ctx, left.name, 228, 365, 310, 42);
  drawText(ctx, right.name, 672, 365, 310, 42);
  return canvas.encode('png');
}

function drawText(ctx: SKRSContext2D, text: string, x: number, y: number, width: number, size: number) {
  text = text.replace(/[\r\n\t\u202a-\u202e\u2066-\u2069]/gu, '');
  ctx.font = `bold ${size}px "Segoe UI", Arial, sans-serif`;
  while (ctx.measureText(text).width > width && size > 20) {
    ctx.font = `bold ${--size}px "Segoe UI", Arial, sans-serif`;
  }
  if (ctx.measureText(text).width > width) {
    const characters = Array.from(text);
    while (characters.length && ctx.measureText(`${characters.join('')}…`).width > width) characters.pop();
    text = `${characters.join('')}…`;
  }
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round'; ctx.lineWidth = 5;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)'; ctx.fillStyle = '#fff';
  ctx.strokeText(text, x, y); ctx.fillText(text, x, y);
}
