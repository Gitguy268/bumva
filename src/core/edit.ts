/**
 * Timeline operations. They mutate a draft project (Immer) and never touch the DOM.
 * Invariant: clips on a track are sorted by start and never overlap.
 */
import { uid } from './id.ts';
import { sliceKeyframes } from './keyframes.ts';
import { frameTicks, snapToFrame } from './time.ts';
import type { Clip, Project, Track } from './types.ts';

export const clipEnd = (c: Clip): number => c.start + c.duration;
export const projectDuration = (p: Project): number =>
  p.tracks.reduce((m, t) => t.clips.reduce((n, c) => Math.max(n, clipEnd(c)), m), 0);

export function findClip(p: Project, id: string): { track: Track; clip: Clip; index: number } | null {
  for (const track of p.tracks) {
    const index = track.clips.findIndex((c) => c.id === id);
    if (index >= 0) return { track, clip: track.clips[index]!, index };
  }
  return null;
}

export function mustClip(p: Project, id: string) {
  const found = findClip(p, id);
  if (!found) throw new Error(`No clip with id ${id}`);
  if (found.track.locked) throw new Error(`Track "${found.track.name}" is locked`);
  return found;
}

export function mustTrack(p: Project, id: string): Track {
  const track = p.tracks.find((t) => t.id === id);
  if (!track) throw new Error(`No track with id ${id}`);
  return track;
}

export const sortTrack = (track: Track): void => {
  track.clips.sort((a, b) => a.start - b.start);
};

/** Longest timeline duration a media clip can have from its in point. */
export function maxDuration(p: Project, c: Clip): number {
  const asset = c.assetId ? p.assets[c.assetId] : undefined;
  if (!asset || asset.kind === 'image') return Number.MAX_SAFE_INTEGER;
  return Math.floor((asset.duration - c.offset) / c.speed);
}

const isTimed = (p: Project, c: Clip): boolean => {
  const asset = c.assetId ? p.assets[c.assetId] : undefined;
  return !!asset && asset.kind !== 'image';
};

/** Copy of the part of `c` between timeline times a and b (inside the clip). */
export function slice(p: Project, c: Clip, a: number, b: number): Clip {
  const from = a - c.start;
  const length = b - a;
  const part: Clip = structuredClone(plain(c));
  part.start = a;
  part.duration = length;
  part.offset = isTimed(p, c) ? c.offset + Math.round(from * c.speed) : 0;
  part.keyframes = sliceKeyframes(plain(c), from, length);
  // A cut caption keeps only the words spoken in this part.
  if (part.type === 'caption' && part.words?.length && part.text && length < c.duration) {
    part.words = part.words
      .filter((w) => (w.start + w.end) / 2 >= from && (w.start + w.end) / 2 < from + length)
      .map((w) => ({ text: w.text, start: Math.max(0, w.start - from), end: Math.min(length, w.end - from) }));
    part.text.text = part.words.map((w) => w.text).join(' ');
  }
  if (a > c.start) {
    delete part.transition;
    delete part.animIn;
    part.fadeIn = 0;
  }
  if (b < clipEnd(c)) {
    delete part.animOut;
    part.fadeOut = 0;
  }
  part.fadeIn = Math.min(part.fadeIn, length);
  part.fadeOut = Math.min(part.fadeOut, length);
  return part;
}

/** Immer drafts can't be structuredCloned. */
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Split one clip at timeline time t. Returns the id of the right half. */
export function splitClip(p: Project, id: string, at: number): string | null {
  const { track, clip, index } = mustClip(p, id);
  const t = snapToFrame(at, p.fps);
  if (t <= clip.start || t >= clipEnd(clip)) return null;
  const left = slice(p, clip, clip.start, t);
  const right = slice(p, clip, t, clipEnd(clip));
  right.id = uid('clip');
  track.clips.splice(index, 1, left, right);
  return right.id;
}

/** Empty [a, b) on a track, trimming or splitting whatever is there. No ripple. */
export function clearRange(p: Project, track: Track, a: number, b: number, keepId?: string): void {
  const out: Clip[] = [];
  for (const c of track.clips) {
    if (c.id === keepId || clipEnd(c) <= a || c.start >= b) {
      out.push(c);
      continue;
    }
    if (c.start < a) out.push(slice(p, c, c.start, a));
    if (clipEnd(c) > b) {
      const tail = slice(p, c, b, clipEnd(c));
      if (c.start < a) tail.id = uid('clip');
      out.push(tail);
    }
  }
  track.clips = out.filter((c) => !(c.type === 'caption' && c.words && !c.words.length && !c.text?.text));
}

export interface Range {
  start: number;
  end: number;
}

export function mergeRanges(ranges: Range[]): Range[] {
  const sorted = ranges.filter((r) => r.end > r.start).map((r) => ({ ...r })).sort((x, y) => x.start - y.start);
  const out: Range[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else out.push(r);
  }
  return out;
}

/**
 * Remove time ranges and close the gaps on every unlocked, sync-locked track
 * (plus any track listed in `also`). Markers move with the picture.
 */
export function rippleDeleteRanges(p: Project, ranges: Range[], also: string[] = []): number {
  const merged = mergeRanges(ranges.map((r) => ({ start: snapToFrame(r.start, p.fps), end: snapToFrame(r.end, p.fps) })));
  let removed = 0;
  for (let i = merged.length - 1; i >= 0; i--) {
    const { start: a, end: b } = merged[i]!;
    const len = b - a;
    removed += len;
    for (const track of p.tracks) {
      if (track.locked || !(track.syncLock || also.includes(track.id))) continue;
      clearRange(p, track, a, b);
      for (const c of track.clips) if (c.start >= b) c.start -= len;
    }
    p.markers = p.markers.filter((m) => m.t < a || m.t >= b);
    for (const m of p.markers) if (m.t >= b) m.t -= len;
  }
  return removed;
}

/**
 * Play [a, b) `factor` times faster on all sync-locked tracks. Media clips are
 * split at the edges and retimed; everything later moves earlier.
 */
export function speedRange(p: Project, a0: number, b0: number, factor: number): void {
  const a = snapToFrame(a0, p.fps);
  const b = snapToFrame(b0, p.fps);
  if (b <= a || factor <= 0) return;
  const length = Math.max(frameTicks(p.fps), snapToFrame((b - a) / factor, p.fps));
  const ratio = length / (b - a);
  const map = (t: number) => (t <= a ? t : t >= b ? t - (b - a) + length : Math.round(a + (t - a) * ratio));
  for (const track of p.tracks) {
    if (track.locked || !track.syncLock) continue;
    for (const edge of [a, b]) {
      const hit = track.clips.find((c) => c.start < edge && clipEnd(c) > edge);
      if (hit) splitClip(p, hit.id, edge);
    }
    for (const c of track.clips) {
      const start = map(c.start);
      const end = map(clipEnd(c));
      if (c.start >= a && clipEnd(c) <= b) {
        if (isTimed(p, c)) c.speed = (c.speed * c.duration) / Math.max(1, end - start);
        for (const frames of Object.values(c.keyframes)) for (const k of frames!) k.t = Math.round(k.t * ratio);
        for (const w of c.words ?? []) {
          w.start = Math.round(w.start * ratio);
          w.end = Math.round(w.end * ratio);
        }
      }
      c.start = start;
      c.duration = Math.max(1, end - start);
    }
    track.clips = track.clips.filter((c) => c.duration > 1 && !(c.type === 'caption' && c.words && !c.words.length && !c.text?.text));
  }
  for (const m of p.markers) m.t = map(m.t);
}

/** Put a clip on a track at `start`, overwriting what is underneath. */
export function placeClip(p: Project, track: Track, clip: Clip, start: number): void {
  clip.start = Math.max(0, snapToFrame(start, p.fps));
  clearRange(p, track, clip.start, clipEnd(clip), clip.id);
  if (!track.clips.some((c) => c.id === clip.id)) track.clips.push(clip);
  sortTrack(track);
}

/** First time at or after `from` where `length` ticks are free on the track. */
export function freeSlot(track: Track, from: number, length: number): number {
  let t = Math.max(0, from);
  for (const c of track.clips) {
    if (clipEnd(c) <= t) continue;
    if (c.start >= t + length) break;
    t = clipEnd(c);
  }
  return t;
}

/** Drag one edge of a clip. With ripple, later clips on the track follow. */
export function trimClip(p: Project, id: string, edge: 'in' | 'out', to: number, ripple = false): void {
  const { track, clip, index } = mustClip(p, id);
  const min = frameTicks(p.fps);
  const target = snapToFrame(to, p.fps);
  const prev = track.clips[index - 1];
  const next = track.clips[index + 1];
  if (edge === 'out') {
    let end = Math.max(clip.start + min, target);
    end = Math.min(end, clip.start + maxDuration(p, clip));
    if (!ripple && next) end = Math.min(end, next.start);
    const delta = end - clipEnd(clip);
    clip.duration = end - clip.start;
    clip.fadeOut = Math.min(clip.fadeOut, clip.duration);
    if (ripple) for (const c of track.clips.slice(index + 1)) c.start += delta;
    return;
  }
  const back = isTimed(p, clip) ? Math.floor(clip.offset / clip.speed) : Number.MAX_SAFE_INTEGER;
  let start = Math.min(clipEnd(clip) - min, target);
  start = Math.max(start, clip.start - back);
  if (!ripple) start = Math.max(start, prev ? clipEnd(prev) : 0);
  const delta = start - clip.start;
  for (const w of clip.words ?? []) {
    w.start -= delta;
    w.end -= delta;
  }
  if (isTimed(p, clip)) clip.offset = Math.max(0, clip.offset + Math.round(delta * clip.speed));
  for (const frames of Object.values(clip.keyframes)) for (const k of frames!) k.t -= delta;
  clip.duration -= delta;
  if (ripple) {
    // The clip stays put; the cut is taken out of its head.
    for (const c of track.clips.slice(index + 1)) c.start -= delta;
  } else {
    clip.start = start;
  }
  clip.fadeIn = Math.min(clip.fadeIn, clip.duration);
}

/** Move the cut between a clip and the one touching its left edge. */
export function rollEdit(p: Project, id: string, to: number): void {
  const { track, clip, index } = mustClip(p, id);
  const prev = track.clips[index - 1];
  if (!prev || clipEnd(prev) !== clip.start) throw new Error('Roll needs two clips that touch');
  const min = frameTicks(p.fps);
  const back = isTimed(p, clip) ? Math.floor(clip.offset / clip.speed) : Number.MAX_SAFE_INTEGER;
  let cut = snapToFrame(to, p.fps);
  cut = Math.max(cut, prev.start + min, clip.start - back);
  cut = Math.min(cut, clipEnd(clip) - min, prev.start + maxDuration(p, prev));
  const delta = cut - clip.start;
  prev.duration += delta;
  if (isTimed(p, clip)) clip.offset = Math.max(0, clip.offset + Math.round(delta * clip.speed));
  clip.start = cut;
  clip.duration -= delta;
}

/** Change which part of the source shows without moving the clip. */
export function slipClip(p: Project, id: string, delta: number): void {
  const { clip } = mustClip(p, id);
  if (!isTimed(p, clip)) return;
  const asset = p.assets[clip.assetId!]!;
  const max = Math.max(0, asset.duration - Math.round(clip.duration * clip.speed));
  clip.offset = Math.min(max, Math.max(0, clip.offset + Math.round(delta * clip.speed)));
}

/** Move a clip between its neighbours, which give or take the time. */
export function slideClip(p: Project, id: string, delta: number): void {
  const { track, clip, index } = mustClip(p, id);
  const prev = track.clips[index - 1];
  const next = track.clips[index + 1];
  if (!prev || !next || clipEnd(prev) !== clip.start || clipEnd(clip) !== next.start) {
    throw new Error('Slide needs a touching clip on both sides');
  }
  const min = frameTicks(p.fps);
  const nextBack = isTimed(p, next) ? Math.floor(next.offset / next.speed) : Number.MAX_SAFE_INTEGER;
  let d = snapToFrame(delta, p.fps);
  d = Math.max(d, min - prev.duration, -nextBack);
  d = Math.min(d, next.duration - min, maxDuration(p, prev) - prev.duration);
  prev.duration += d;
  clip.start += d;
  next.start += d;
  next.duration -= d;
  if (isTimed(p, next)) next.offset = Math.max(0, next.offset + Math.round(d * next.speed));
}

export function setSpeed(p: Project, id: string, speed: number, ripple: boolean): void {
  const { track, clip, index } = mustClip(p, id);
  const next = Math.min(16, Math.max(0.1, speed));
  const sourceSpan = clip.duration * clip.speed;
  const oldEnd = clipEnd(clip);
  clip.speed = next;
  let duration = Math.max(frameTicks(p.fps), snapToFrame(sourceSpan / next, p.fps));
  duration = Math.min(duration, maxDuration(p, clip));
  const following = track.clips[index + 1];
  if (!ripple && following) duration = Math.min(duration, following.start - clip.start);
  clip.duration = duration;
  if (ripple) {
    const delta = clipEnd(clip) - oldEnd;
    for (const c of track.clips.slice(index + 1)) c.start += delta;
  }
}

/** Times worth snapping to: clip edges, markers, playhead, zero. */
export function snapPoints(p: Project, exclude: string[] = []): number[] {
  const points = new Set<number>([0]);
  for (const t of p.tracks) {
    for (const c of t.clips) {
      if (exclude.includes(c.id)) continue;
      points.add(c.start);
      points.add(clipEnd(c));
    }
  }
  for (const m of p.markers) points.add(m.t);
  return [...points].sort((a, b) => a - b);
}

export function nearestSnap(points: number[], t: number, tolerance: number): number | null {
  let best: number | null = null;
  for (const point of points) {
    const d = Math.abs(point - t);
    if (d <= tolerance && (best === null || d < Math.abs(best - t))) best = point;
  }
  return best;
}
