/** In, out and loop animations as pure functions of clip time. */
import { TICKS } from './time.ts';
import type { Clip } from './types.ts';

export interface AnimState {
  dx: number;
  dy: number;
  scale: number;
  rotation: number;
  opacity: number;
  blur: number;
  /** Fraction of text shown (typewriter). */
  reveal: number;
  /** Fraction of the width visible from the left. */
  wipe: number;
}

export const neutralAnim = (): AnimState => ({ dx: 0, dy: 0, scale: 1, rotation: 0, opacity: 1, blur: 0, reveal: 1, wipe: 1 });

const easeOut = (u: number) => 1 - Math.pow(1 - u, 3);
const backOut = (u: number) => 1 + 2.70158 * Math.pow(u - 1, 3) + 1.70158 * Math.pow(u - 1, 2);

/** u runs 0 (hidden) to 1 (in place). */
function enter(id: string, u: number, s: AnimState, width: number, height: number): void {
  const e = easeOut(u);
  const away = 1 - e;
  switch (id) {
    case 'fade': s.opacity *= u; break;
    case 'rise': s.dy += away * height * 0.12; s.opacity *= Math.min(1, u * 2); break;
    case 'drop': s.dy -= away * height * 0.12; s.opacity *= Math.min(1, u * 2); break;
    case 'slide-left': s.dx += away * width; break;
    case 'slide-right': s.dx -= away * width; break;
    case 'zoom': s.scale *= 0.6 + 0.4 * e; s.opacity *= Math.min(1, u * 2); break;
    case 'pop': s.scale *= Math.max(0.001, backOut(u)); s.opacity *= Math.min(1, u * 4); break;
    case 'spin': s.rotation -= away * 180; s.scale *= Math.max(0.001, e); s.opacity *= u; break;
    case 'blur': s.blur = Math.max(s.blur, away); s.opacity *= u; break;
    case 'typewriter': s.reveal = u; break;
    case 'wipe': s.wipe = e; break;
  }
}

export function animationAt(clip: Clip, t: number, width: number, height: number): AnimState {
  const s = neutralAnim();
  if (clip.animIn && t < clip.animIn.duration) enter(clip.animIn.id, Math.max(0, t / clip.animIn.duration), s, width, height);
  const left = clip.duration - t;
  if (clip.animOut && left < clip.animOut.duration) enter(clip.animOut.id, Math.max(0, left / clip.animOut.duration), s, width, height);
  if (clip.animLoop) {
    const period = Math.max(clip.animLoop.duration, TICKS / 10);
    const phase = ((t % period) / period) * Math.PI * 2;
    switch (clip.animLoop.id) {
      case 'pulse': s.scale *= 1 + 0.06 * Math.sin(phase); break;
      case 'float': s.dy += Math.sin(phase) * height * 0.012; break;
      case 'wiggle': s.rotation += Math.sin(phase * 3) * 6; break;
      case 'spin': s.rotation += (phase * 180) / Math.PI; break;
      case 'blink': s.opacity *= Math.sin(phase) > -0.3 ? 1 : 0.15; break;
      case 'shake': s.dx += Math.sin(phase * 13) * width * 0.004; s.dy += Math.cos(phase * 17) * height * 0.004; break;
      case 'kenburns': s.scale *= 1 + 0.18 * (t / Math.max(1, clip.duration)); break;
    }
  }
  return s;
}
