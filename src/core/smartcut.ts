/**
 * Find dead air or dead picture. The method (threshold, then drop very short
 * runs, then add margins) follows auto-editor by WyattBlue (Unlicense).
 */
import { clipEnd, type Range } from './edit.ts';
import { TICKS } from './time.ts';
import type { Clip } from './types.ts';

export interface Analysis {
  /** Values per second of source. */
  rate: number;
  /** Peak level per slot, 0..1. */
  loudness: Float32Array;
  /** Fraction of pixels that changed per slot, 0..1. */
  motion?: Float32Array;
}

export interface CutOptions {
  method: 'audio' | 'motion' | 'either' | 'both';
  /** Level that counts as sound, 0..1. */
  threshold: number;
  motionThreshold: number;
  /** Seconds kept before and after active parts. */
  marginBefore: number;
  marginAfter: number;
  /** Quiet runs shorter than this are kept. */
  minCut: number;
  /** Active runs shorter than this are dropped. */
  minClip: number;
}

export const defaultCutOptions = (): CutOptions => ({
  method: 'audio', threshold: 0.04, motionThreshold: 0.02, marginBefore: 0.2, marginAfter: 0.2, minCut: 0.2, minClip: 0.1,
});

export const dbToLevel = (db: number): number => Math.pow(10, db / 20);
export const levelToDb = (level: number): number => 20 * Math.log10(Math.max(level, 1e-6));

/** Flip runs of `value` shorter than `min` slots. */
function removeShort(flags: Uint8Array, value: 0 | 1, min: number): void {
  let i = 0;
  while (i < flags.length) {
    let j = i;
    while (j < flags.length && flags[j] === flags[i]) j++;
    if (flags[i] === value && j - i < min) flags.fill(value ? 0 : 1, i, j);
    i = j;
  }
}

/** 1 where the material should be kept. */
export function activity(a: Analysis, o: CutOptions): Uint8Array {
  const n = o.method === 'motion' && a.motion ? a.motion.length : a.loudness.length;
  const flags = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const loud = (a.loudness[i] ?? 0) >= o.threshold;
    const moving = (a.motion?.[i] ?? 0) >= o.motionThreshold;
    const keep = o.method === 'audio' ? loud : o.method === 'motion' ? moving : o.method === 'either' ? loud || moving : loud && moving;
    flags[i] = keep ? 1 : 0;
  }
  removeShort(flags, 1, Math.round(o.minClip * a.rate));
  removeShort(flags, 0, Math.round(o.minCut * a.rate));
  const before = Math.round(o.marginBefore * a.rate);
  const after = Math.round(o.marginAfter * a.rate);
  const out = flags.slice();
  for (let i = 0; i < n; i++) {
    if (!flags[i]) continue;
    if (i === 0 || !flags[i - 1]) out.fill(1, Math.max(0, i - before), i);
    if (i === n - 1 || !flags[i + 1]) out.fill(1, i + 1, Math.min(n, i + 1 + after));
  }
  return out;
}

/** Inactive stretches in source seconds. */
export function quietRanges(a: Analysis, o: CutOptions): Range[] {
  const flags = activity(a, o);
  const out: Range[] = [];
  let start = -1;
  for (let i = 0; i <= flags.length; i++) {
    const quiet = i < flags.length && !flags[i];
    if (quiet && start < 0) start = i;
    if (!quiet && start >= 0) {
      out.push({ start: start / a.rate, end: i / a.rate });
      start = -1;
    }
  }
  return out;
}

/** Map source-second ranges onto the timeline part of a clip, in ticks. */
export function toTimeline(clip: Clip, ranges: Range[]): Range[] {
  const out: Range[] = [];
  for (const r of ranges) {
    const start = clip.start + Math.round((r.start * TICKS - clip.offset) / clip.speed);
    const end = clip.start + Math.round((r.end * TICKS - clip.offset) / clip.speed);
    const a = Math.max(clip.start, start);
    const b = Math.min(clipEnd(clip), end);
    if (b - a > TICKS / 100) out.push({ start: a, end: b });
  }
  return out;
}
