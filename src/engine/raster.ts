/** Titles, captions, shapes, stickers and solids drawn with Canvas 2D. */
import { STICKERS } from '../core/design.ts';
import type { Clip, ShapeSpec, TextSpec, TextStyle, Word } from '../core/types.ts';

export interface Raster {
  canvas: OffscreenCanvas;
  key: string;
}

const cache = new Map<string, OffscreenCanvas>();

function cached(key: string, make: () => OffscreenCanvas): Raster {
  let canvas = cache.get(key);
  if (canvas) cache.delete(key);
  else canvas = make();
  cache.set(key, canvas);
  if (cache.size > 64) cache.delete(cache.keys().next().value!);
  return { canvas, key };
}

export const clearRasterCache = (): void => cache.clear();

const fontOf = (s: TextStyle) => `${s.italic ? 'italic ' : ''}${s.weight} ${s.size}px "${s.font}", system-ui, sans-serif`;

interface Token {
  text: string;
  /** Index among all words, for caption highlighting. */
  index: number;
}

function wrap(ctx: OffscreenCanvasRenderingContext2D, text: string, max: number): Token[][] {
  let index = 0;
  const lines: Token[][] = [];
  for (const paragraph of text.split('\n')) {
    let line: Token[] = [];
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const trial = [...line.map((t) => t.text), word].join(' ');
      if (line.length && ctx.measureText(trial).width > max) {
        lines.push(line);
        line = [];
      }
      line.push({ text: word, index: index++ });
    }
    lines.push(line);
  }
  return lines;
}

function textCanvas(spec: TextSpec, frameWidth: number, reveal: number, highlight: number, highlightColor: string): OffscreenCanvas {
  const probe = new OffscreenCanvas(8, 8).getContext('2d')!;
  probe.font = fontOf(spec);
  probe.letterSpacing = `${spec.letterSpacing}px`;
  const text = spec.uppercase ? spec.text.toUpperCase() : spec.text;
  const lines = wrap(probe, text, Math.max(spec.size, frameWidth * spec.maxWidth));
  const widths = lines.map((l) => probe.measureText(l.map((t) => t.text).join(' ')).width);
  const lineHeight = spec.size * spec.lineHeight;
  const pad = Math.ceil((spec.background ? spec.backgroundPad : 0) + spec.strokeWidth + spec.shadowBlur * 1.5 + Math.abs(spec.shadowY) + spec.size * 0.2);
  const inner = Math.ceil(Math.max(1, ...widths));
  const canvas = new OffscreenCanvas(Math.min(8192, inner + pad * 2), Math.min(8192, Math.ceil(lines.length * lineHeight) + pad * 2));
  const ctx = canvas.getContext('2d')!;
  ctx.font = fontOf(spec);
  ctx.letterSpacing = `${spec.letterSpacing}px`;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';

  if (spec.background) {
    ctx.fillStyle = spec.background;
    ctx.beginPath();
    ctx.roundRect(pad - spec.backgroundPad, pad - spec.backgroundPad / 2, inner + spec.backgroundPad * 2, lines.length * lineHeight + spec.backgroundPad, spec.backgroundRadius);
    ctx.fill();
  }

  let shown = Math.round(reveal * lines.reduce((n, l) => n + l.reduce((m, t) => m + t.text.length + 1, 0), 0));
  lines.forEach((line, row) => {
    const width = widths[row]!;
    let x = spec.align === 'left' ? pad : spec.align === 'right' ? pad + inner - width : pad + (inner - width) / 2;
    const y = pad + row * lineHeight + lineHeight / 2;
    for (const token of line) {
      const part = reveal >= 1 ? token.text : token.text.slice(0, Math.max(0, shown));
      shown -= token.text.length + 1;
      if (spec.shadowBlur > 0 || spec.shadowY !== 0) {
        ctx.shadowColor = spec.shadow;
        ctx.shadowBlur = spec.shadowBlur;
        ctx.shadowOffsetY = spec.shadowY;
      }
      if (spec.strokeWidth > 0) {
        ctx.strokeStyle = spec.stroke;
        ctx.lineWidth = spec.strokeWidth;
        ctx.strokeText(part, x, y);
        ctx.shadowColor = 'transparent';
      }
      if (spec.color2) {
        const g = ctx.createLinearGradient(0, y - spec.size / 2, 0, y + spec.size / 2);
        g.addColorStop(0, spec.color);
        g.addColorStop(1, spec.color2);
        ctx.fillStyle = g;
      } else {
        ctx.fillStyle = spec.color;
      }
      if (token.index === highlight) ctx.fillStyle = highlightColor;
      ctx.fillText(part, x, y);
      ctx.shadowColor = 'transparent';
      x += ctx.measureText(`${token.text} `).width;
    }
  });
  return canvas;
}

function shapePath(spec: ShapeSpec, w: number, h: number): Path2D {
  const p = new Path2D();
  switch (spec.shape) {
    case 'rect': p.roundRect(0, 0, w, h, Math.min(spec.radius, w / 2, h / 2)); break;
    case 'ellipse': p.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2); break;
    case 'triangle': p.moveTo(w / 2, 0); p.lineTo(w, h); p.lineTo(0, h); p.closePath(); break;
    case 'line': p.roundRect(0, 0, w, h, h / 2); break;
    case 'arrow':
      p.moveTo(0, h * 0.32); p.lineTo(w * 0.62, h * 0.32); p.lineTo(w * 0.62, 0); p.lineTo(w, h / 2);
      p.lineTo(w * 0.62, h); p.lineTo(w * 0.62, h * 0.68); p.lineTo(0, h * 0.68); p.closePath();
      break;
    case 'star':
      for (let i = 0; i < 10; i++) {
        const a = (i * Math.PI) / 5 - Math.PI / 2;
        const r = i % 2 ? 0.22 : 0.5;
        p.lineTo(w / 2 + Math.cos(a) * r * w, h / 2 + Math.sin(a) * r * h);
      }
      p.closePath();
      break;
    case 'heart':
      p.moveTo(w / 2, h);
      p.bezierCurveTo(-w * 0.35, h * 0.45, w * 0.12, -h * 0.2, w / 2, h * 0.24);
      p.bezierCurveTo(w * 0.88, -h * 0.2, w * 1.35, h * 0.45, w / 2, h);
      break;
    case 'bubble':
      p.roundRect(0, 0, w, h * 0.8, Math.min(spec.radius * 2, w / 2, h * 0.4));
      p.moveTo(w * 0.22, h * 0.78); p.lineTo(w * 0.16, h); p.lineTo(w * 0.42, h * 0.78); p.closePath();
      break;
  }
  return p;
}

function shapeCanvas(spec: ShapeSpec): OffscreenCanvas {
  const w = Math.max(1, spec.width);
  const h = Math.max(1, spec.height);
  const pad = Math.ceil(spec.strokeWidth) + 2;
  const canvas = new OffscreenCanvas(Math.ceil(w) + pad * 2, Math.ceil(h) + pad * 2);
  const ctx = canvas.getContext('2d')!;
  ctx.translate(pad, pad);
  const path = shapePath(spec, w, h);
  if (spec.fill2) {
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, spec.fill);
    g.addColorStop(1, spec.fill2);
    ctx.fillStyle = g;
  } else {
    ctx.fillStyle = spec.fill;
  }
  ctx.fill(path);
  if (spec.strokeWidth > 0) {
    ctx.strokeStyle = spec.stroke;
    ctx.lineWidth = spec.strokeWidth;
    ctx.lineJoin = 'round';
    ctx.stroke(path);
  }
  return canvas;
}

export interface CaptionLook extends TextStyle {
  position: number;
  highlight: string;
  mode: 'line' | 'word';
}

/** The word being spoken at `t` ticks into a caption. */
export function activeWord(words: Word[] | undefined, t: number): number {
  if (!words) return -1;
  let active = -1;
  for (let i = 0; i < words.length; i++) if (words[i]!.start <= t) active = i;
  return active;
}

export function rasterClip(clip: Clip, frame: { width: number; height: number }, reveal: number, clipTime: number, captions: CaptionLook): Raster | null {
  if (clip.type === 'text' && clip.text) {
    const shown = Math.round(reveal * 200) / 200;
    return cached(`t:${JSON.stringify(clip.text)}:${frame.width}:${shown}`, () => textCanvas(clip.text!, frame.width, shown, -1, ''));
  }
  if (clip.type === 'caption' && clip.text) {
    // Caption text follows the project style; position comes from the style too.
    const { position: _p, highlight, mode, ...style } = captions;
    const index = activeWord(clip.words, clipTime);
    const spec: TextSpec = { ...style, text: clip.text.text, maxWidth: 0.86 };
    if (mode === 'word' && clip.words?.length) spec.text = clip.words[Math.max(0, index)]!.text;
    const mark = mode === 'line' && clip.words?.length ? index : -1;
    return cached(`c:${JSON.stringify(spec)}:${frame.width}:${mark}:${highlight}`, () => textCanvas(spec, frame.width, 1, mark, highlight));
  }
  if (clip.type === 'shape' && clip.shape) return cached(`s:${JSON.stringify(clip.shape)}`, () => shapeCanvas(clip.shape!));
  if (clip.type === 'sticker' && clip.sticker) {
    const { id, color, size } = clip.sticker;
    return cached(`k:${id}:${color}:${Math.round(size)}`, () => {
      const canvas = new OffscreenCanvas(Math.max(1, Math.round(size)), Math.max(1, Math.round(size)));
      const ctx = canvas.getContext('2d')!;
      ctx.scale(size / 100, size / 100);
      ctx.fillStyle = color;
      ctx.fill(new Path2D(STICKERS[id] ?? STICKERS.spark), 'evenodd');
      return canvas;
    });
  }
  if (clip.type === 'solid' && clip.solid) {
    const { color, color2 } = clip.solid;
    return cached(`f:${color}:${color2}`, () => {
      const canvas = new OffscreenCanvas(256, 256);
      const ctx = canvas.getContext('2d')!;
      if (color2) {
        const g = ctx.createLinearGradient(0, 0, 256, 256);
        g.addColorStop(0, color);
        g.addColorStop(1, color2);
        ctx.fillStyle = g;
      } else {
        ctx.fillStyle = color;
      }
      ctx.fillRect(0, 0, 256, 256);
      return canvas;
    });
  }
  return null;
}
