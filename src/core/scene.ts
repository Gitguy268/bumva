/** What is visible at a time, with keyframes, animations and looks resolved. Pure. */
import { animationAt, neutralAnim, type AnimState } from './animate.ts';
import { LOOKS } from './design.ts';
import { clipEnd } from './edit.ts';
import { valueAt } from './keyframes.ts';
import { frameTicks } from './time.ts';
import type { Clip, ColorSettings, CurvePoint, Param, Project, Track, Transform } from './types.ts';

export interface Layer {
  clip: Clip;
  track: Track;
  /** Ticks from the clip start (can pass the end during a transition). */
  clipTime: number;
  /** Ticks into the source media. */
  sourceTime: number;
  transform: Transform;
  anim: AnimState;
}

export type SceneItem =
  | { kind: 'layer'; layer: Layer }
  | { kind: 'transition'; type: string; progress: number; from: Layer; to: Layer };

function layer(p: Project, track: Track, clip: Clip, t: number): Layer {
  const clipTime = t - clip.start;
  const local = Math.min(clipTime, clip.duration);
  const asset = clip.assetId ? p.assets[clip.assetId] : undefined;
  let sourceTime = clip.offset + Math.round(clipTime * clip.speed);
  if (asset && asset.duration) sourceTime = Math.min(sourceTime, asset.duration - frameTicks(p.fps));
  const transform = {
    x: valueAt(clip, 'x', local), y: valueAt(clip, 'y', local), scale: valueAt(clip, 'scale', local),
    rotation: valueAt(clip, 'rotation', local), opacity: valueAt(clip, 'opacity', local),
  };
  const anim = clipTime <= clip.duration ? animationAt(clip, clipTime, p.width, p.height) : neutralAnim();
  return { clip, track, clipTime, sourceTime: Math.max(0, sourceTime), transform, anim };
}

/** Bottom to top. Caption tracks always end up on top. */
export function sceneAt(p: Project, t: number): SceneItem[] {
  const out: SceneItem[] = [];
  const tracks = [...p.tracks.filter((x) => x.kind === 'video'), ...p.tracks.filter((x) => x.kind === 'caption')];
  for (const track of tracks) {
    if (track.hidden) continue;
    const i = track.clips.findIndex((c) => c.start <= t && clipEnd(c) > t);
    if (i < 0) continue;
    const clip = track.clips[i]!;
    const prev = track.clips[i - 1];
    const tr = clip.transition;
    if (tr && prev && clipEnd(prev) === clip.start && t < clip.start + tr.duration) {
      out.push({ kind: 'transition', type: tr.type, progress: (t - clip.start) / tr.duration, from: layer(p, track, prev, t), to: layer(p, track, clip, t) });
    } else {
      out.push({ kind: 'layer', layer: layer(p, track, clip, t) });
    }
  }
  return out;
}

const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));

/** Clip colour settings with keyframes and the chosen look folded in. */
export function resolveColor(clip: Clip, clipTime: number): ColorSettings {
  const c = clip.color;
  const out: ColorSettings = { ...c, lift: { ...c.lift }, gamma: { ...c.gamma }, gain: { ...c.gain } };
  for (const key of ['exposure', 'contrast', 'saturation', 'temperature', 'tint', 'blur'] as const satisfies Param[]) {
    out[key] = valueAt(clip, key, clipTime);
  }
  const look = LOOKS.find((l) => l.id === c.look);
  if (!look) return out;
  const k = c.lookAmount;
  for (const [key, value] of Object.entries(look.apply)) {
    if (typeof value === 'number') {
      const name = key as 'exposure';
      out[name] = clamp1(out[name] + value * k);
    } else if (key === 'lift' || key === 'gamma' || key === 'gain') {
      const w = value as ColorSettings['lift'];
      out[key] = { x: clamp1(out[key].x + w.x * k), y: clamp1(out[key].y + w.y * k), l: clamp1(out[key].l + w.l * k) };
    }
  }
  return out;
}

/** RGB offsets for a wheel puck: x leans red/blue, y leans green/magenta. */
export function wheelRgb(w: { x: number; y: number; l: number }): [number, number, number] {
  return [w.x * 0.5 - w.y * 0.25 + w.l, w.y * 0.5 + w.l, -w.x * 0.5 - w.y * 0.25 + w.l];
}

/** Monotone cubic (Fritsch-Carlson), so curves never overshoot. */
export function curve(points: CurvePoint[]): (x: number) => number {
  const p = [...points].sort((a, b) => a.x - b.x).filter((q, i, all) => i === 0 || q.x > all[i - 1]!.x);
  if (p.length < 2) return (x) => (p[0]?.y ?? x);
  const d = p.slice(1).map((q, i) => (q.y - p[i]!.y) / (q.x - p[i]!.x));
  const m = p.map((_, i) => (i === 0 ? d[0]! : i === p.length - 1 ? d[i - 1]! : d[i - 1]! * d[i]! <= 0 ? 0 : (d[i - 1]! + d[i]!) / 2));
  for (let i = 0; i < d.length; i++) {
    if (d[i] === 0) {
      m[i] = m[i + 1] = 0;
      continue;
    }
    const s = Math.hypot(m[i]! / d[i]!, m[i + 1]! / d[i]!);
    if (s > 3) {
      m[i] = (3 / s) * m[i]!;
      m[i + 1] = (3 / s) * m[i + 1]!;
    }
  }
  return (x) => {
    if (x <= p[0]!.x) return p[0]!.y;
    if (x >= p[p.length - 1]!.x) return p[p.length - 1]!.y;
    let i = 0;
    while (x > p[i + 1]!.x) i++;
    const h = p[i + 1]!.x - p[i]!.x;
    const u = (x - p[i]!.x) / h;
    const u2 = u * u;
    const u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * p[i]!.y + (u3 - 2 * u2 + u) * h * m[i]! + (-2 * u3 + 3 * u2) * p[i + 1]!.y + (u3 - u2) * h * m[i + 1]!;
  };
}

/** 256 RGBA entries: each channel's curve applied after the master curve. */
export function curveTable(curves: ColorSettings['curves']): Uint8Array {
  const master = curve(curves.master);
  const channels = [curve(curves.r), curve(curves.g), curve(curves.b)];
  const out = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    const m = Math.max(0, Math.min(1, master(i / 255)));
    for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(Math.max(0, Math.min(1, channels[c]!(m))) * 255);
    out[i * 4 + 3] = 255;
  }
  return out;
}
