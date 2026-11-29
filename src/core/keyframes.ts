import type { Clip, Ease, Keyframe, Param } from './types.ts';

export function easeValue(ease: Ease, u: number): number {
  switch (ease) {
    case 'hold': return 0;
    case 'ease-in': return u * u;
    case 'ease-out': return 1 - (1 - u) * (1 - u);
    case 'ease': return u * u * (3 - 2 * u);
    default: return u;
  }
}

/** Value of a sorted keyframe list at clip time t; holds the ends. */
export function sample(frames: Keyframe[] | undefined, t: number, fallback: number): number {
  if (!frames || frames.length === 0) return fallback;
  if (t <= frames[0]!.t) return frames[0]!.v;
  const last = frames[frames.length - 1]!;
  if (t >= last.t) return last.v;
  let i = 1;
  while (frames[i]!.t < t) i++;
  const a = frames[i - 1]!;
  const b = frames[i]!;
  return a.v + (b.v - a.v) * easeValue(a.ease, (t - a.t) / (b.t - a.t));
}

export function staticValue(clip: Clip, param: Param): number {
  switch (param) {
    case 'x': case 'y': case 'scale': case 'rotation': case 'opacity': return clip.transform[param];
    case 'volume': return clip.volume;
    default: return clip.color[param];
  }
}

export const valueAt = (clip: Clip, param: Param, clipTime: number): number =>
  sample(clip.keyframes[param], clipTime, staticValue(clip, param));

/** Keyframes of the part of a clip starting `from` ticks in and lasting `length`. */
export function sliceKeyframes(clip: Clip, from: number, length: number): Clip['keyframes'] {
  const out: Clip['keyframes'] = {};
  for (const [name, frames] of Object.entries(clip.keyframes) as [Param, Keyframe[]][]) {
    if (!frames.length) continue;
    const inside = frames.filter((k) => k.t > from && k.t < from + length).map((k) => ({ ...k, t: k.t - from }));
    const before = [...frames].reverse().find((k) => k.t <= from);
    const head: Keyframe = { t: 0, v: sample(frames, from, 0), ease: before?.ease ?? 'linear' };
    const list = [head, ...inside];
    if (frames.some((k) => k.t >= from + length)) list.push({ t: length, v: sample(frames, from + length, 0), ease: 'linear' });
    out[name] = list;
  }
  return out;
}
