/**
 * Board diagrams as images (canvas → PNG): one picture of the mistake and one of its correction,
 * with arrows, highlighted squares and an Arabic caption. Pieces are the app's own 2D set.
 */
import { ChessGame, type Color } from '@arab-chess/chess-core';
import { pieceUrl, type PieceCode } from '../board/pieces2d';

export interface Arrow { from: string; to: string; color: string; dashed?: boolean; width?: number }
export interface DiagramOptions {
  fen: string;
  orientation: Color;
  arrows?: Arrow[];
  marks?: { sq: string; color: string }[];
  title: string;
  /** Badge drawn on the right of the title, e.g. "??" or "✓". */
  badge?: { text: string; color: string };
  caption?: string;
  footer?: string;
}

export const COLORS = {
  light: '#efe4c9', dark: '#a27c55', frame: '#2a1d14', ink: '#f6efe2', sub: '#d9c9ad',
  bad: '#e04b3a', good: '#2fa865', reply: '#f0a020', hint: '#3f8fd8',
};

const imgCache = new Map<string, Promise<HTMLImageElement>>();
function pieceImage(code: PieceCode): Promise<HTMLImageElement> {
  let p = imgCache.get(code);
  if (!p) {
    p = new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = pieceUrl(code); });
    imgCache.set(code, p);
  }
  return p;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  // Never break inside an isolated left-to-right run (a line of moves stays together).
  const words = text.match(/\u2066[^\u2069]*\u2069\S*|\S+/g) ?? [];
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const t = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t;
  }
  if (cur) lines.push(cur);
  return lines;
}

const FONT = '"IBM Plex Sans Arabic", "Segoe UI", Tahoma, sans-serif';

export async function renderDiagram(o: DiagramOptions, scale = 2): Promise<HTMLCanvasElement> {
  await document.fonts?.ready;
  const W = 560, pad = 24, sq = (W - pad * 2) / 8, boardTop = 96;
  const measure = document.createElement('canvas').getContext('2d')!;
  measure.font = `500 16px ${FONT}`;
  const capLines = o.caption ? wrap(measure, o.caption, W - pad * 2) : [];
  const H = boardTop + sq * 8 + 18 + capLines.length * 26 + (o.footer ? 34 : 14);

  const canvas = document.createElement('canvas');
  canvas.width = W * scale; canvas.height = H * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);
  ctx.fillStyle = COLORS.frame; ctx.fillRect(0, 0, W, H);

  // Title + badge (right-to-left).
  ctx.direction = 'rtl'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
  let x = W - pad;
  if (o.badge) {
    ctx.font = `800 22px ${FONT}`;
    const bw = Math.max(40, ctx.measureText(o.badge.text).width + 20);
    ctx.fillStyle = o.badge.color;
    ctx.beginPath(); ctx.roundRect(x - bw, 22, bw, 36, 10); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
    ctx.fillText(o.badge.text, x - bw / 2, 41);
    ctx.textAlign = 'right';
    x -= bw + 12;
  }
  ctx.fillStyle = COLORS.ink; ctx.font = `700 22px ${FONT}`;
  ctx.fillText(o.title, x, 41, x - pad);
  ctx.fillStyle = COLORS.sub; ctx.font = `400 13px ${FONT}`;
  ctx.fillText('شطرنج العرب · تحليل محرك العرب', W - pad, 76);

  // Board
  const flip = o.orientation === 'b';
  const toXY = (s: string) => {
    const f = s.charCodeAt(0) - 97, r = Number(s[1]) - 1;
    const cx = flip ? 7 - f : f, cy = flip ? r : 7 - r;
    return { x: pad + cx * sq, y: boardTop + cy * sq };
  };
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const { x: X, y: Y } = toXY(String.fromCharCode(97 + f) + (r + 1));
    ctx.fillStyle = (f + r) % 2 === 0 ? COLORS.dark : COLORS.light;
    ctx.fillRect(X, Y, sq, sq);
  }
  for (const m of o.marks ?? []) {
    const { x: X, y: Y } = toXY(m.sq);
    ctx.fillStyle = m.color; ctx.globalAlpha = 0.45; ctx.fillRect(X, Y, sq, sq); ctx.globalAlpha = 1;
  }
  // Coordinates, in the corner of the edge squares, in the opposite square colour.
  ctx.direction = 'ltr'; ctx.font = `600 11px ${FONT}`; ctx.textBaseline = 'alphabetic';
  const isDark = (s: string) => ((s.charCodeAt(0) - 97) + (Number(s[1]) - 1)) % 2 === 0;
  for (let i = 0; i < 8; i++) {
    const file = String.fromCharCode(97 + (flip ? 7 - i : i));
    const bottom = file + (flip ? '8' : '1');
    ctx.textAlign = 'right'; ctx.fillStyle = isDark(bottom) ? COLORS.light : COLORS.dark;
    ctx.fillText(file, pad + (i + 1) * sq - 3, boardTop + 8 * sq - 4);
    const rank = String(flip ? i + 1 : 8 - i);
    const left = (flip ? 'h' : 'a') + rank;
    ctx.textAlign = 'left'; ctx.fillStyle = isDark(left) ? COLORS.light : COLORS.dark;
    ctx.fillText(rank, pad + 3, boardTop + i * sq + 13);
  }
  // Pieces
  const g = new ChessGame(o.fen);
  const draws: Promise<void>[] = [];
  for (const [s, p] of g.pieces()) {
    const { x: X, y: Y } = toXY(s);
    draws.push(pieceImage(`${p.color}${p.type}` as PieceCode).then((img) => { ctx.drawImage(img, X + sq * 0.04, Y + sq * 0.04, sq * 0.92, sq * 0.92); }));
  }
  await Promise.all(draws);
  // Arrows (last drawn on top: pass the main arrow last).
  for (const a of o.arrows ?? []) {
    const A = toXY(a.from), B = toXY(a.to);
    const x1 = A.x + sq / 2, y1 = A.y + sq / 2, x2 = B.x + sq / 2, y2 = B.y + sq / 2;
    const ang = Math.atan2(y2 - y1, x2 - x1);
    const w = a.width ?? sq * 0.17, head = w * 2.6;
    const ex = x2 - Math.cos(ang) * head * 0.9, ey = y2 - Math.sin(ang) * head * 0.9;
    ctx.save();
    ctx.globalAlpha = 0.86; ctx.strokeStyle = a.color; ctx.fillStyle = a.color; ctx.lineCap = 'round'; ctx.lineWidth = w;
    if (a.dashed) ctx.setLineDash([w * 1.2, w * 0.9]);
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(ex, ey); ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - head * Math.cos(ang - 0.5), y2 - head * Math.sin(ang - 0.5));
    ctx.lineTo(x2 - head * Math.cos(ang + 0.5), y2 - head * Math.sin(ang + 0.5));
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  // Caption
  ctx.direction = 'rtl'; ctx.textAlign = 'right'; ctx.textBaseline = 'top';
  ctx.fillStyle = COLORS.ink; ctx.font = `500 16px ${FONT}`;
  let y = boardTop + sq * 8 + 14;
  for (const l of capLines) { ctx.fillText(l, W - pad, y); y += 26; }
  if (o.footer) { ctx.fillStyle = COLORS.sub; ctx.font = `400 13px ${FONT}`; ctx.fillText(o.footer, W - pad, y + 6); }
  return canvas;
}

export function canvasToPngUrl(c: HTMLCanvasElement): Promise<string> {
  return new Promise((resolve) => c.toBlob((b) => resolve(b ? URL.createObjectURL(b) : c.toDataURL('image/png')), 'image/png'));
}
