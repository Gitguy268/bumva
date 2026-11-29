/** Bumva's own text styles, stickers, looks, animations, transitions and templates. */
import { defaultText, newClip } from './defaults.ts';
import { sec } from './time.ts';
import type { Clip, ColorSettings, ShapeSpec, TextSpec } from './types.ts';

export const FONTS = ['Inter', 'Anton', 'Bebas Neue', 'Playfair Display', 'Caveat', 'JetBrains Mono'];

export const TEXT_PRESETS: { id: string; name: string; style: Partial<TextSpec> }[] = [
  { id: 'headline', name: 'Headline', style: { font: 'Anton', size: 160, weight: 400, uppercase: true } },
  { id: 'title', name: 'Clean title', style: { font: 'Inter', size: 110, weight: 800 } },
  { id: 'subtitle', name: 'Subtitle', style: { font: 'Inter', size: 56, weight: 500 } },
  { id: 'lower', name: 'Name bar', style: { font: 'Inter', size: 52, weight: 700, background: '#111827', backgroundPad: 28, backgroundRadius: 8, align: 'left' } },
  { id: 'pop', name: 'Pop', style: { font: 'Anton', size: 130, weight: 400, color: '#ffe14d', stroke: '#1b1b1b', strokeWidth: 16, uppercase: true } },
  { id: 'neon', name: 'Neon', style: { font: 'Bebas Neue', size: 150, weight: 400, color: '#9ff8ff', shadow: '#00e5ff', shadowBlur: 40 } },
  { id: 'editorial', name: 'Editorial', style: { font: 'Playfair Display', size: 120, weight: 700, italic: true } },
  { id: 'hand', name: 'Handwritten', style: { font: 'Caveat', size: 130, weight: 700, color: '#fff4d6' } },
  { id: 'code', name: 'Terminal', style: { font: 'JetBrains Mono', size: 60, weight: 500, color: '#7dfc9a', background: '#04130a', backgroundPad: 30 } },
  { id: 'sunset', name: 'Sunset', style: { font: 'Anton', size: 150, weight: 400, color: '#ffd166', color2: '#ef476f', uppercase: true } },
  { id: 'outline', name: 'Outline', style: { font: 'Anton', size: 170, weight: 400, color: 'transparent', stroke: '#ffffff', strokeWidth: 6, uppercase: true } },
  { id: 'sticker', name: 'Label', style: { font: 'Inter', size: 64, weight: 800, color: '#101010', background: '#ffffff', backgroundPad: 26, backgroundRadius: 60 } },
];

export const SHAPES: ShapeSpec['shape'][] = ['rect', 'ellipse', 'triangle', 'star', 'line', 'arrow', 'heart', 'bubble'];

export const defaultShape = (shape: ShapeSpec['shape']): ShapeSpec => ({
  shape, width: shape === 'line' || shape === 'arrow' ? 600 : 360, height: shape === 'line' ? 12 : shape === 'arrow' ? 160 : 360,
  fill: '#6d5efc', fill2: '', stroke: '#ffffff', strokeWidth: 0, radius: 24,
});

/** 100 x 100 SVG path data, drawn for Bumva. */
export const STICKERS: Record<string, string> = {
  spark: 'M50 2 L59 41 L98 50 L59 59 L50 98 L41 59 L2 50 L41 41 Z',
  check: 'M8 54 L22 40 L40 58 L78 18 L92 32 L40 86 Z',
  cross: 'M22 8 L50 36 L78 8 L92 22 L64 50 L92 78 L78 92 L50 64 L22 92 L8 78 L36 50 L8 22 Z',
  bolt: 'M58 2 L18 56 L46 56 L40 98 L84 40 L54 40 Z',
  play: 'M50 2 A48 48 0 1 0 50.1 2 Z M40 30 L72 50 L40 70 Z',
  pin: 'M50 4 C30 4 16 19 16 38 C16 62 50 98 50 98 C50 98 84 62 84 38 C84 19 70 4 50 4 Z M50 24 A14 14 0 1 0 50.1 24 Z',
  crown: 'M8 78 L14 24 L34 50 L50 12 L66 50 L86 24 L92 78 Z M8 84 H92 V94 H8 Z',
  flame: 'M52 2 C58 26 86 36 82 64 C80 84 66 98 50 98 C32 98 18 84 18 66 C18 52 26 44 32 36 C34 48 40 52 46 52 C36 34 42 14 52 2 Z',
  music: 'M36 18 L86 6 V70 A14 12 0 1 1 76 59 V26 L46 33 V82 A14 12 0 1 1 36 71 Z',
  paw: 'M50 50 C66 50 80 72 74 84 C68 94 58 84 50 84 C42 84 32 94 26 84 C20 72 34 50 50 50 Z M14 38 A10 13 0 1 0 14.1 38 Z M36 12 A10 13 0 1 0 36.1 12 Z M64 12 A10 13 0 1 0 64.1 12 Z M86 38 A10 13 0 1 0 86.1 38 Z',
  bell: 'M50 6 C34 6 24 20 24 38 V58 L12 76 H88 L76 58 V38 C76 20 66 6 50 6 Z M38 82 H62 C62 98 38 98 38 82 Z',
  thumb: 'M8 44 H26 V92 H8 Z M32 44 L50 8 C62 8 64 20 60 38 H86 C94 38 96 48 90 52 C96 56 94 66 86 68 C90 74 86 82 80 82 C82 88 76 92 70 92 H32 Z',
};

export interface Look {
  id: string;
  name: string;
  apply: Partial<ColorSettings>;
}

export const LOOKS: Look[] = [
  { id: 'warm', name: 'Warm film', apply: { temperature: 0.28, contrast: 0.08, saturation: 0.05, highlights: -0.15, shadows: 0.1 } },
  { id: 'teal', name: 'Teal and orange', apply: { contrast: 0.15, saturation: 0.1, lift: { x: -0.25, y: -0.12, l: 0 }, gain: { x: 0.22, y: 0.08, l: 0 } } },
  { id: 'mono', name: 'Monochrome', apply: { saturation: -1, contrast: 0.12 } },
  { id: 'noir', name: 'Noir', apply: { saturation: -1, contrast: 0.45, exposure: -0.15, vignette: 0.55 } },
  { id: 'faded', name: 'Faded', apply: { contrast: -0.25, saturation: -0.18, lift: { x: 0, y: 0, l: 0.12 } } },
  { id: 'vivid', name: 'Vivid', apply: { saturation: 0.35, contrast: 0.18, sharpen: 0.25 } },
  { id: 'cool', name: 'Cold morning', apply: { temperature: -0.3, tint: -0.04, saturation: -0.08, shadows: 0.08 } },
  { id: 'dream', name: 'Dream', apply: { highlights: 0.25, contrast: -0.12, saturation: 0.08, blur: 0.08, vignette: 0.2 } },
];

export const ANIMATIONS_IN = ['fade', 'rise', 'drop', 'slide-left', 'slide-right', 'zoom', 'pop', 'spin', 'blur', 'typewriter', 'wipe'];
export const ANIMATIONS_OUT = ['fade', 'rise', 'drop', 'slide-left', 'slide-right', 'zoom', 'pop', 'spin', 'blur', 'wipe'];
export const ANIMATIONS_LOOP = ['pulse', 'float', 'wiggle', 'spin', 'blink', 'shake', 'kenburns'];

export const TRANSITIONS = [
  'crossfade', 'dip-black', 'dip-white', 'wipe-left', 'wipe-right', 'wipe-up', 'wipe-down', 'slide-left',
  'slide-right', 'push-up', 'zoom', 'circle', 'blinds', 'pixelate', 'glitch', 'clock', 'blur',
] as const;

export const ASPECTS = [
  { id: '16:9', name: 'Landscape 16:9', width: 1920, height: 1080 },
  { id: '9:16', name: 'Vertical 9:16', width: 1080, height: 1920 },
  { id: '1:1', name: 'Square 1:1', width: 1080, height: 1080 },
  { id: '4:5', name: 'Portrait 4:5', width: 1080, height: 1350 },
];

export interface Template {
  id: string;
  name: string;
  /** Swatch colours for the card. */
  swatch: [string, string];
  /** Layers from bottom to top, built for the given frame size. */
  build: (width: number, height: number) => Clip[];
}

const LEN = sec(4);
const unit = (w: number, h: number) => Math.min(w, h) / 1080;

function textLayer(w: number, h: number, text: string, style: Partial<TextSpec>, x: number, y: number, anim = 'rise', delay = 0): Clip {
  const u = unit(w, h);
  const spec = { ...defaultText(text), ...style };
  spec.size = Math.round(spec.size * u);
  spec.strokeWidth *= u;
  spec.shadowBlur *= u;
  spec.backgroundPad *= u;
  spec.backgroundRadius *= u;
  return newClip({
    type: 'text', name: text.split('\n')[0]!.slice(0, 24), start: sec(delay), duration: LEN - sec(delay), text: spec,
    transform: { x: x * w, y: y * h, scale: 1, rotation: 0, opacity: 1 },
    animIn: { id: anim, duration: sec(0.6) }, animOut: { id: 'fade', duration: sec(0.3) },
  });
}

function background(color: string, color2 = ''): Clip {
  return newClip({ type: 'solid', name: 'Background', start: 0, duration: LEN, solid: { color, color2 } });
}

function shapeLayer(w: number, h: number, spec: Partial<ShapeSpec> & Pick<ShapeSpec, 'shape'>, x: number, y: number, anim = 'zoom'): Clip {
  const u = unit(w, h);
  const s = { ...defaultShape(spec.shape), ...spec };
  return newClip({
    type: 'shape', name: spec.shape, start: 0, duration: LEN,
    shape: { ...s, width: s.width * u, height: s.height * u, strokeWidth: s.strokeWidth * u, radius: s.radius * u },
    transform: { x: x * w, y: y * h, scale: 1, rotation: 0, opacity: 1 },
    animIn: { id: anim, duration: sec(0.7) },
  });
}

function sticker(w: number, h: number, id: string, color: string, size: number, x: number, y: number, loop = 'float'): Clip {
  return newClip({
    type: 'sticker', name: id, start: 0, duration: LEN, sticker: { id, color, size: size * unit(w, h) },
    transform: { x: x * w, y: y * h, scale: 1, rotation: 0, opacity: 1 },
    animIn: { id: 'pop', duration: sec(0.5) }, animLoop: { id: loop, duration: sec(2) },
  });
}

export const TEMPLATES: Template[] = [
  { id: 'bold-intro', name: 'Bold intro', swatch: ['#111111', '#ffe14d'], build: (w, h) => [
    background('#111111'),
    textLayer(w, h, 'BIG NEWS', { font: 'Anton', size: 220, weight: 400, color: '#ffe14d' }, 0, -0.05, 'pop'),
    textLayer(w, h, 'something worth watching', { size: 52, weight: 500 }, 0, 0.13, 'rise', 0.35),
  ] },
  { id: 'gradient-title', name: 'Gradient title', swatch: ['#6d5efc', '#ff7a90'], build: (w, h) => [
    background('#6d5efc', '#ff7a90'),
    textLayer(w, h, 'Chapter one', { size: 130, weight: 800 }, 0, -0.03, 'blur'),
    textLayer(w, h, 'where it starts', { font: 'Caveat', size: 80 }, 0, 0.11, 'typewriter', 0.4),
  ] },
  { id: 'lower-third', name: 'Lower third', swatch: ['#111827', '#38bdf8'], build: (w, h) => [
    shapeLayer(w, h, { shape: 'rect', width: 14, height: 150, fill: '#38bdf8', radius: 4 }, -0.36, 0.31, 'rise'),
    textLayer(w, h, 'Alex Morgan', { size: 64, weight: 800, align: 'left', shadow: '#000000aa', shadowBlur: 18 }, -0.2, 0.285, 'slide-right'),
    textLayer(w, h, 'Field producer', { size: 40, weight: 500, align: 'left', color: '#bae6fd', shadow: '#000000aa', shadowBlur: 18 }, -0.2, 0.35, 'slide-right', 0.2),
  ] },
  { id: 'quote', name: 'Quote card', swatch: ['#f4efe6', '#1f2937'], build: (w, h) => [
    background('#f4efe6'),
    textLayer(w, h, '“Make it simple,\nthen make it move.”', { font: 'Playfair Display', size: 88, weight: 700, italic: true, color: '#1f2937' }, 0, -0.04, 'fade'),
    textLayer(w, h, 'YOUR NAME', { size: 34, weight: 700, color: '#b45309', letterSpacing: 8 }, 0, 0.18, 'rise', 0.5),
  ] },
  { id: 'countdown', name: 'Top three', swatch: ['#0f172a', '#f97316'], build: (w, h) => [
    background('#0f172a', '#1e293b'),
    shapeLayer(w, h, { shape: 'ellipse', width: 420, height: 420, fill: '#f97316' }, 0, -0.08, 'pop'),
    textLayer(w, h, '#3', { font: 'Anton', size: 220, weight: 400 }, 0, -0.08, 'pop', 0.15),
    textLayer(w, h, 'The one nobody expects', { size: 60, weight: 700 }, 0, 0.23, 'rise', 0.4),
  ] },
  { id: 'sale', name: 'Sale', swatch: ['#ef4444', '#fff7ed'], build: (w, h) => [
    background('#ef4444', '#b91c1c'),
    sticker(w, h, 'spark', '#fde047', 190, -0.3, -0.25, 'spin'),
    sticker(w, h, 'spark', '#fde047', 120, 0.31, 0.22, 'spin'),
    textLayer(w, h, '50% OFF', { font: 'Anton', size: 240, weight: 400, color: '#fff7ed' }, 0, -0.04, 'zoom'),
    textLayer(w, h, 'This weekend only', { size: 54, weight: 700, color: '#101010', background: '#fde047', backgroundRadius: 60 }, 0, 0.17, 'rise', 0.4),
  ] },
  { id: 'subscribe', name: 'Subscribe end card', swatch: ['#18181b', '#ef4444'], build: (w, h) => [
    background('#18181b'),
    textLayer(w, h, 'Thanks for watching', { size: 90, weight: 800 }, 0, -0.14, 'rise'),
    textLayer(w, h, 'Subscribe', { size: 60, weight: 800, background: '#ef4444', backgroundPad: 34, backgroundRadius: 60 }, 0, 0.08, 'pop', 0.4),
    sticker(w, h, 'bell', '#ffffff', 110, 0.2, 0.08, 'wiggle'),
  ] },
  { id: 'recipe', name: 'Step by step', swatch: ['#ecfccb', '#365314'], build: (w, h) => [
    background('#ecfccb'),
    textLayer(w, h, 'STEP 1', { font: 'Bebas Neue', size: 90, weight: 400, color: '#65a30d', letterSpacing: 6 }, 0, -0.2, 'drop'),
    textLayer(w, h, 'Chop everything\nbefore you start', { size: 90, weight: 800, color: '#1a2e05' }, 0, 0.02, 'rise', 0.25),
  ] },
  { id: 'podcast', name: 'Podcast card', swatch: ['#1e1b4b', '#a78bfa'], build: (w, h) => [
    background('#1e1b4b', '#312e81'),
    sticker(w, h, 'music', '#a78bfa', 220, 0, -0.2, 'pulse'),
    textLayer(w, h, 'Episode 12', { size: 100, weight: 800 }, 0, 0.06, 'fade'),
    textLayer(w, h, 'Notes from the cutting room', { size: 46, weight: 500, color: '#c4b5fd' }, 0, 0.18, 'fade', 0.3),
  ] },
  { id: 'travel', name: 'Travel opener', swatch: ['#0ea5e9', '#fef3c7'], build: (w, h) => [
    textLayer(w, h, 'LISBON', { font: 'Anton', size: 230, weight: 400, color: '#fef3c7', shadow: '#00000066', shadowBlur: 30 }, 0, 0, 'wipe'),
    sticker(w, h, 'pin', '#0ea5e9', 120, 0, -0.2, 'float'),
    textLayer(w, h, 'three days, one camera', { font: 'Caveat', size: 72, shadow: '#000000aa', shadowBlur: 16 }, 0, 0.16, 'typewriter', 0.5),
  ] },
  { id: 'news', name: 'News banner', swatch: ['#b91c1c', '#ffffff'], build: (w, h) => [
    shapeLayer(w, h, { shape: 'rect', width: 1700, height: 150, fill: '#b91c1c', radius: 0 }, 0, 0.34, 'slide-left'),
    textLayer(w, h, 'BREAKING: your headline goes here', { size: 52, weight: 800 }, 0, 0.34, 'slide-right', 0.3),
  ] },
  { id: 'neon-night', name: 'Neon night', swatch: ['#05010f', '#22d3ee'], build: (w, h) => [
    background('#05010f', '#1a0533'),
    textLayer(w, h, 'AFTER DARK', { font: 'Bebas Neue', size: 210, weight: 400, color: '#cffafe', shadow: '#22d3ee', shadowBlur: 50 }, 0, -0.02, 'blur'),
    textLayer(w, h, 'friday 9pm', { font: 'JetBrains Mono', size: 48, weight: 500, color: '#f0abfc' }, 0, 0.15, 'typewriter', 0.5),
  ] },
];
