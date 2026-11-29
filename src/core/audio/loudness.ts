/** Integrated and momentary loudness after ITU-R BS.1770-4 (stereo). */
import { Biquad, type Coeffs, type Stereo } from './dsp.ts';

/** The two K-weighting stages, derived for any sample rate. */
export function kWeighting(rate: number): [Coeffs, Coeffs] {
  const shelf = (): Coeffs => {
    const K = Math.tan((Math.PI * 1681.974450955533) / rate);
    const Q = 0.7071752369554196;
    const Vh = Math.pow(10, 3.999843853973347 / 20);
    const Vb = Math.pow(Vh, 0.4996667741545416);
    const a0 = 1 + K / Q + K * K;
    return [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0];
  };
  const high = (): Coeffs => {
    const K = Math.tan((Math.PI * 38.13547087602444) / rate);
    const Q = 0.5003270373238773;
    const a0 = 1 + K / Q + K * K;
    return [1, -2, 1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0];
  };
  return [shelf(), high()];
}

const lufs = (power: number) => -0.691 + 10 * Math.log10(Math.max(power, 1e-12));

export class LoudnessMeter {
  private filters: Biquad[];
  /** Mean square of each 100 ms step. */
  private steps: number[] = [];
  private sum = 0;
  private count = 0;
  private stepSize: number;
  peak = 0;

  constructor(rate: number) {
    this.filters = kWeighting(rate).map((c) => new Biquad(c));
    this.stepSize = Math.round(rate / 10);
  }

  push(block: Stereo): void {
    const copy: Stereo = [block[0].slice(), block[1].slice()];
    for (const c of copy) for (let i = 0; i < c.length; i++) this.peak = Math.max(this.peak, Math.abs(c[i]!));
    for (const f of this.filters) f.process(copy);
    for (let i = 0; i < copy[0].length; i++) {
      this.sum += copy[0][i]! ** 2 + copy[1][i]! ** 2;
      if (++this.count === this.stepSize) {
        this.steps.push(this.sum / this.stepSize);
        this.sum = 0;
        this.count = 0;
      }
    }
  }

  private block(end: number, size: number): number {
    let s = 0;
    for (let i = end - size; i < end; i++) s += this.steps[i]!;
    return s / size;
  }

  /** Last 400 ms, or -Infinity before that. */
  momentary(): number {
    return this.steps.length < 4 ? -Infinity : lufs(this.block(this.steps.length, 4));
  }

  integrated(): number {
    const blocks: number[] = [];
    for (let end = 4; end <= this.steps.length; end++) blocks.push(this.block(end, 4));
    const gate = (list: number[], floor: number) => list.filter((b) => lufs(b) > floor);
    const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
    const loud = gate(blocks, -70);
    if (!loud.length) return -Infinity;
    const relative = gate(loud, lufs(mean(loud)) - 10);
    return lufs(mean(relative));
  }
}
