/** Small sample-by-sample processors. Stereo, in place, state kept between blocks. */
import type { AudioEffect } from '../types.ts';
import { Declick } from './declick.ts';

export type Stereo = [Float32Array, Float32Array];

export interface Processor {
  process(block: Stereo): void;
}

export const dbToGain = (db: number): number => Math.pow(10, db / 20);
export const gainToDb = (gain: number): number => 20 * Math.log10(Math.max(gain, 1e-9));

export type Coeffs = [b0: number, b1: number, b2: number, a1: number, a2: number];

/** RBJ cookbook filters. */
export function biquadCoeffs(type: 'peak' | 'lowshelf' | 'highshelf' | 'highpass', rate: number, freq: number, gainDb = 0, q = 0.707): Coeffs {
  const A = Math.pow(10, gainDb / 40);
  const w = (2 * Math.PI * Math.min(freq, rate * 0.45)) / rate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
  if (type === 'peak') {
    [b0, b1, b2] = [1 + alpha * A, -2 * cos, 1 - alpha * A];
    [a0, a1, a2] = [1 + alpha / A, -2 * cos, 1 - alpha / A];
  } else if (type === 'highpass') {
    [b0, b1, b2] = [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2];
    [a0, a1, a2] = [1 + alpha, -2 * cos, 1 - alpha];
  } else {
    const s = type === 'lowshelf' ? 1 : -1;
    const r = 2 * Math.sqrt(A) * alpha;
    b0 = A * (A + 1 - s * (A - 1) * cos + r);
    b1 = s * 2 * A * (A - 1 - s * (A + 1) * cos);
    b2 = A * (A + 1 - s * (A - 1) * cos - r);
    a0 = A + 1 + s * (A - 1) * cos + r;
    a1 = s * -2 * (A - 1 + s * (A + 1) * cos);
    a2 = A + 1 + s * (A - 1) * cos - r;
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}

export class Biquad implements Processor {
  private z = [0, 0, 0, 0];
  constructor(private c: Coeffs) {}
  process(block: Stereo): void {
    const [b0, b1, b2, a1, a2] = this.c;
    for (let ch = 0; ch < 2; ch++) {
      const x = block[ch]!;
      let z1 = this.z[ch * 2]!;
      let z2 = this.z[ch * 2 + 1]!;
      for (let i = 0; i < x.length; i++) {
        const input = x[i]!;
        const y = b0 * input + z1;
        z1 = b1 * input - a1 * y + z2;
        z2 = b2 * input - a2 * y;
        x[i] = y;
      }
      this.z[ch * 2] = z1;
      this.z[ch * 2 + 1] = z2;
    }
  }
}

const smooth = (ms: number, rate: number) => Math.exp(-1 / (Math.max(0.1, ms) * 0.001 * rate));

class Dynamics implements Processor {
  private env = 0;
  private att: number;
  private rel: number;
  constructor(rate: number, attackMs: number, releaseMs: number, private curve: (level: number) => number) {
    this.att = smooth(attackMs, rate);
    this.rel = smooth(releaseMs, rate);
  }
  process([l, r]: Stereo): void {
    for (let i = 0; i < l.length; i++) {
      const peak = Math.max(Math.abs(l[i]!), Math.abs(r[i]!));
      const k = peak > this.env ? this.att : this.rel;
      this.env = peak + k * (this.env - peak);
      const g = this.curve(this.env);
      l[i]! *= g;
      r[i]! *= g;
    }
  }
}

export class Limiter implements Processor {
  private gain = 1;
  private rel: number;
  private ceiling: number;
  constructor(rate: number, ceilingDb: number, releaseMs: number) {
    this.ceiling = dbToGain(ceilingDb);
    this.rel = smooth(releaseMs, rate);
  }
  process([l, r]: Stereo): void {
    for (let i = 0; i < l.length; i++) {
      const peak = Math.max(Math.abs(l[i]!), Math.abs(r[i]!));
      const wanted = peak > this.ceiling ? this.ceiling / peak : 1;
      // Instant attack, so nothing goes over; smooth release.
      this.gain = wanted < this.gain ? wanted : wanted + this.rel * (this.gain - wanted);
      l[i]! *= this.gain;
      r[i]! *= this.gain;
    }
  }
}

class Delay implements Processor {
  private buf: Stereo;
  private pos = 0;
  constructor(rate: number, seconds: number, private feedback: number, private mix: number) {
    const n = Math.max(1, Math.round(Math.min(2, seconds) * rate));
    this.buf = [new Float32Array(n), new Float32Array(n)];
  }
  process(block: Stereo): void {
    const n = this.buf[0].length;
    for (let i = 0; i < block[0].length; i++) {
      for (let ch = 0; ch < 2; ch++) {
        const wet = this.buf[ch]![this.pos]!;
        this.buf[ch]![this.pos] = block[ch]![i]! + wet * this.feedback;
        block[ch]![i]! += wet * this.mix;
      }
      this.pos = (this.pos + 1) % n;
    }
  }
}

/** Parallel damped combs into series all-passes (the classic Schroeder/Moorer layout). */
class Reverb implements Processor {
  private channels: { combs: { buf: Float32Array; pos: number; low: number }[]; passes: { buf: Float32Array; pos: number }[] }[];
  private feedback: number;
  constructor(rate: number, size: number, private mix: number) {
    this.feedback = 0.7 + 0.28 * Math.min(1, Math.max(0, size));
    const k = rate / 44100;
    this.channels = [0, 23].map((spread) => ({
      combs: [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617].map((n) => ({ buf: new Float32Array(Math.round((n + spread) * k)), pos: 0, low: 0 })),
      passes: [556, 441, 341, 225].map((n) => ({ buf: new Float32Array(Math.round((n + spread) * k)), pos: 0 })),
    }));
  }
  process(block: Stereo): void {
    for (let ch = 0; ch < 2; ch++) {
      const x = block[ch]!;
      const { combs, passes } = this.channels[ch]!;
      for (let i = 0; i < x.length; i++) {
        const input = x[i]! * 0.015;
        let out = 0;
        for (const c of combs) {
          const y = c.buf[c.pos]!;
          c.low = y * 0.8 + c.low * 0.2;
          c.buf[c.pos] = input + c.low * this.feedback;
          c.pos = (c.pos + 1) % c.buf.length;
          out += y;
        }
        for (const p of passes) {
          const y = p.buf[p.pos]!;
          p.buf[p.pos] = out + y * 0.5;
          p.pos = (p.pos + 1) % p.buf.length;
          out = y - out;
        }
        x[i] = x[i]! * (1 - this.mix) + out * this.mix * 3;
      }
    }
  }
}

export function makeEffect(effect: AudioEffect, rate: number): Processor[] {
  const p = effect.params;
  switch (effect.type) {
    case 'eq': {
      const chain: Processor[] = [];
      if (p.highpass! > 10) chain.push(new Biquad(biquadCoeffs('highpass', rate, p.highpass!)));
      if (p.low) chain.push(new Biquad(biquadCoeffs('lowshelf', rate, 150, p.low)));
      if (p.mid) chain.push(new Biquad(biquadCoeffs('peak', rate, p.midFreq ?? 1200, p.mid, 1)));
      if (p.high) chain.push(new Biquad(biquadCoeffs('highshelf', rate, 6000, p.high)));
      return chain;
    }
    case 'compressor': {
      const makeup = dbToGain(p.makeup ?? 0);
      const slope = 1 - 1 / Math.max(1, p.ratio!);
      return [new Dynamics(rate, p.attack!, p.release!, (level) => {
        const over = gainToDb(level) - p.threshold!;
        return over > 0 ? dbToGain(-over * slope) * makeup : makeup;
      })];
    }
    case 'limiter': return [new Limiter(rate, p.ceiling!, p.release!)];
    case 'gate': {
      const open = dbToGain(p.threshold!);
      return [new Dynamics(rate, 1, p.release!, (level) => (level >= open ? 1 : Math.pow(level / open, 3)))];
    }
    case 'reverb': return [new Reverb(rate, p.size!, p.mix!)];
    case 'delay': return [new Delay(rate, p.time!, Math.min(0.9, p.feedback!), p.mix!)];
    case 'declick': return [new Declick(rate)];
  }
}
