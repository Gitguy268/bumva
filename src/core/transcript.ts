/** Word timings live on assets in source time; these map them to the timeline. */
import { clipEnd, type Range } from './edit.ts';
import { TICKS } from './time.ts';
import type { Project, Word } from './types.ts';

export interface TimelineWord extends Word {
  clipId: string;
}

export function timelineWords(p: Project): TimelineWord[] {
  const out: TimelineWord[] = [];
  for (const track of p.tracks) {
    if (track.kind === 'caption' || track.muted) continue;
    for (const clip of track.clips) {
      const words = clip.assetId ? p.assets[clip.assetId]?.transcript : undefined;
      if (!words || clip.muted) continue;
      const to = clip.offset + clip.duration * clip.speed;
      for (const w of words) {
        const mid = (w.start + w.end) / 2;
        if (mid < clip.offset || mid >= to) continue;
        const start = clip.start + Math.round((Math.max(w.start, clip.offset) - clip.offset) / clip.speed);
        const end = clip.start + Math.round((Math.min(w.end, to) - clip.offset) / clip.speed);
        out.push({ text: w.text, start, end: Math.min(clipEnd(clip), Math.max(start + 1, end)), clipId: clip.id });
      }
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

const FILLERS = new Set(['um', 'uh', 'umm', 'uhm', 'erm', 'er', 'ah', 'hmm', 'mm', 'mhm', 'eh', 'ehm', 'uhh', 'ahh']);
export const isFiller = (text: string): boolean => FILLERS.has(text.toLowerCase().replace(/[^a-z]/g, ''));

/**
 * Timeline ranges to remove for a set of word indices. Neighbouring words merge,
 * and each range takes the silence up to the next kept word.
 */
export function rangesForWords(words: TimelineWord[], indices: number[]): Range[] {
  const chosen = new Set(indices);
  const out: Range[] = [];
  for (let i = 0; i < words.length; i++) {
    if (!chosen.has(i)) continue;
    let j = i;
    while (chosen.has(j + 1) && words[j + 1]) j++;
    const start = words[i]!.start;
    const next = words[j + 1];
    const gap = next ? next.start - words[j]!.end : 0;
    const end = next && gap >= 0 && gap < TICKS * 0.6 ? next.start : words[j]!.end;
    out.push({ start, end });
    i = j;
  }
  return out;
}

export interface Cue {
  start: number;
  end: number;
  text: string;
  words?: Word[];
}

/** Group words into caption cues. Word times inside a cue are relative to it. */
export function cuesFromWords(words: Word[], maxChars = 32, maxWords = 7): Cue[] {
  const cues: Cue[] = [];
  let group: Word[] = [];
  const flush = () => {
    if (!group.length) return;
    const start = group[0]!.start;
    cues.push({
      start, end: group[group.length - 1]!.end, text: group.map((w) => w.text).join(' '),
      words: group.map((w) => ({ text: w.text, start: w.start - start, end: w.end - start })),
    });
    group = [];
  };
  for (const w of words) {
    const text = w.text.trim();
    if (!text) continue;
    const last = group[group.length - 1];
    const length = group.reduce((n, g) => n + g.text.length + 1, 0);
    if (last && (length + text.length > maxChars || group.length >= maxWords || w.start - last.end > TICKS * 0.7)) flush();
    group.push({ ...w, text });
    if (/[.!?]$/.test(text)) flush();
  }
  flush();
  return cues;
}
