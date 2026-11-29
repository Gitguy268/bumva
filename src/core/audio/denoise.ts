/** Spectral gate: learn the quiet floor of each frequency, then turn it down. */
import type { Stereo } from './dsp.ts';

export const FFT_SIZE = 1024;
const HOP = FFT_SIZE / 4;

export function fft(re: Float32Array, im: Float32Array, inverse = false): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j]!, re[i]!];
      [im[i], im[j]] = [im[j]!, im[i]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(angle);
    const wi = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b]! * cr - im[b]! * ci;
        const ti = re[b]! * ci + im[b]! * cr;
        re[b] = re[a]! - tr;
        im[b] = im[a]! - ti;
        re[a]! += tr;
        im[a]! += ti;
        [cr, ci] = [cr * wr - ci * wi, cr * wi + ci * wr];
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) {
    re[i]! /= n;
    im[i]! /= n;
  }
}

const window = Float32Array.from({ length: FFT_SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT_SIZE));

/** Per-bin noise floor: the 15th percentile magnitude over all frames. */
export function noiseProfile(mono: Float32Array): Float32Array {
  const bins = FFT_SIZE / 2 + 1;
  const mags: number[][] = Array.from({ length: bins }, () => []);
  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  for (let at = 0; at + FFT_SIZE <= mono.length; at += FFT_SIZE) {
    let energy = 0;
    for (let i = 0; i < FFT_SIZE; i++) {
      re[i] = mono[at + i]! * window[i]!;
      im[i] = 0;
      energy += mono[at + i]! ** 2;
    }
    if (energy === 0) continue; // digital silence says nothing about the noise
    fft(re, im);
    for (let b = 0; b < bins; b++) mags[b]!.push(Math.hypot(re[b]!, im[b]!));
  }
  return Float32Array.from(mags, (list) => {
    list.sort((a, b) => a - b);
    return list[Math.floor(list.length * 0.15)] ?? 0;
  });
}

/**
 * Denoise a block. Callers pass FFT_SIZE extra samples on both sides and use only
 * the middle, so any block boundary gives the same result.
 */
export function denoise(block: Stereo, profile: Float32Array, amount: number): Stereo {
  const n = block[0].length;
  const out: Stereo = [new Float32Array(n), new Float32Array(n)];
  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  const floorGain = 1 - 0.95 * amount;
  for (let ch = 0; ch < 2; ch++) {
    const x = block[ch]!;
    const y = out[ch]!;
    for (let at = -FFT_SIZE + HOP; at < n; at += HOP) {
      for (let i = 0; i < FFT_SIZE; i++) {
        re[i] = (x[at + i] ?? 0) * window[i]!;
        im[i] = 0;
      }
      fft(re, im);
      for (let b = 0; b <= FFT_SIZE / 2; b++) {
        const mag = Math.hypot(re[b]!, im[b]!);
        const threshold = profile[b]! * (1.5 + amount * 2);
        const gain = mag <= 0 ? 0 : Math.max(floorGain, Math.min(1, 1 - (threshold / mag) ** 2));
        re[b]! *= gain;
        im[b]! *= gain;
        if (b > 0 && b < FFT_SIZE / 2) {
          re[FFT_SIZE - b]! *= gain;
          im[FFT_SIZE - b]! *= gain;
        }
      }
      fft(re, im, true);
      // Hann analysis and synthesis at 75% overlap sum to 1.5.
      for (let i = 0; i < FFT_SIZE; i++) {
        const j = at + i;
        if (j >= 0 && j < n) y[j]! += (re[i]! * window[i]!) / 1.5;
      }
    }
  }
  return out;
}
