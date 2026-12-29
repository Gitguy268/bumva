/** Where faces are in a video, sampled about ten times per second in source time. */
import { sec } from './time.ts';

/** Left, top, width and height as fractions of the picture. */
export type FaceBox = [x: number, y: number, width: number, height: number];

export interface FaceSample {
  /** Source time in ticks. */
  t: number;
  boxes: FaceBox[];
}

/** The compositor's limit; see `uFaces` in the layer shader. */
export const MAX_FACES = 64;
/** Covers the whole picture. */
const EVERYTHING: FaceBox[] = [[-1, -1, 3, 3]];
/** A face the detector loses or has not found yet stays hidden this long. */
const HOLD = sec(0.5);

/** The same face in the next sample: overlapping, or moved by less than its own size. */
function match(box: FaceBox, others: FaceBox[]): FaceBox | undefined {
  let best: FaceBox | undefined;
  let nearest = 1;
  for (const o of others) {
    const w = Math.max(box[2], o[2]);
    const h = Math.max(box[3], o[3]);
    const d = Math.hypot((box[0] + box[2] / 2 - o[0] - o[2] / 2) / w, (box[1] + box[3] / 2 - o[1] - o[3] / 2) / h);
    if (d < nearest && Math.min(box[2], o[2]) > w / 2) {
      nearest = d;
      best = o;
    }
  }
  return best;
}

/** Boxes to hide at a source time. Without samples nothing is known, so everything is hidden. */
export function facesAt(samples: FaceSample[] | undefined, time: number): FaceBox[] {
  if (!samples?.length) return EVERYTHING;
  let low = 0;
  let high = samples.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (samples[mid]!.t <= time) low = mid + 1;
    else high = mid;
  }
  const before = samples[low - 1];
  const after = samples[low];
  const out: FaceBox[] = [];
  const u = before && after ? (time - before.t) / (after.t - before.t) : 0;
  for (const a of before?.boxes ?? []) {
    const b = after && match(a, after.boxes);
    out.push(b ? (a.map((v, i) => v + (b[i]! - v) * u) as FaceBox) : a);
  }
  for (const b of after?.boxes ?? []) if (!before || !match(b, before.boxes)) out.push(b);
  // Faces that vanish or appear a little further away: the detector blinks when someone turns.
  for (const [from, step] of [[low - 1, -1], [low, 1]] as const) {
    for (let i = from + step; samples[i] && Math.abs(samples[i]!.t - time) <= HOLD; i += step) {
      for (const box of samples[i]!.boxes) if (!match(box, samples[i - step]!.boxes) && !match(box, out)) out.push(box);
    }
  }
  return out.length > MAX_FACES ? EVERYTHING : out;
}
