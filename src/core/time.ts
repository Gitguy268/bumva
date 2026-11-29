/**
 * Timeline time is an integer number of ticks ("flicks", 1/705 600 000 s).
 * Every common frame rate, including the 1000/1001 ones, and every common
 * sample rate divides it exactly, so edits never drift.
 */
export const TICKS = 705_600_000;

export interface Rate {
  num: number;
  den: number;
}

export const RATES: Record<string, Rate> = {
  '23.976': { num: 24000, den: 1001 },
  '24': { num: 24, den: 1 },
  '25': { num: 25, den: 1 },
  '29.97': { num: 30000, den: 1001 },
  '30': { num: 30, den: 1 },
  '50': { num: 50, den: 1 },
  '59.94': { num: 60000, den: 1001 },
  '60': { num: 60, den: 1 },
};

export const sec = (seconds: number): number => Math.round(seconds * TICKS);
export const toSec = (ticks: number): number => ticks / TICKS;
export const fpsValue = (r: Rate): number => r.num / r.den;
export const frameTicks = (r: Rate): number => (TICKS * r.den) / r.num;
export const toFrame = (ticks: number, r: Rate): number => Math.floor(ticks / frameTicks(r) + 1e-6);
export const frameToTicks = (frame: number, r: Rate): number => Math.round(frame * frameTicks(r));
export const snapToFrame = (ticks: number, r: Rate): number => frameToTicks(Math.round(ticks / frameTicks(r)), r);

/** HH:MM:SS:FF, non drop-frame, counted at the nominal (rounded) rate. */
export function timecode(ticks: number, r: Rate): string {
  const base = Math.round(fpsValue(r));
  const total = Math.max(0, toFrame(ticks, r));
  const p = (n: number) => String(n).padStart(2, '0');
  const s = Math.floor(total / base);
  return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}:${p(total % base)}`;
}

/** m:ss.s for compact labels. */
export function clockLabel(ticks: number): string {
  const s = Math.max(0, toSec(ticks));
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
}
