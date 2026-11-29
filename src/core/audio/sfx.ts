/** Sound effects made from maths, so there is nothing to license. */
import type { Stereo } from './dsp.ts';

export const SFX = ['whoosh', 'pop', 'click', 'ding', 'riser', 'boom', 'beep', 'shutter'] as const;
export type Sfx = (typeof SFX)[number];

export function synth(name: Sfx, rate = 48000): Stereo {
  const length: Record<Sfx, number> = { whoosh: 0.8, pop: 0.18, click: 0.06, ding: 1.4, riser: 2, boom: 1.6, beep: 0.25, shutter: 0.2 };
  const n = Math.round(length[name] * rate);
  const out = new Float32Array(n);
  let seed = 1;
  const noise = () => (seed = (seed * 48271) % 2147483647) / 1073741823 - 1;
  let low = 0;
  let phase = 0;
  const tone = (freq: number) => Math.sin((phase += (2 * Math.PI * freq) / rate));
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const u = i / n;
    let v = 0;
    switch (name) {
      case 'whoosh': low += (noise() - low) * (0.02 + 0.25 * Math.sin(Math.PI * u)); v = low * Math.sin(Math.PI * u) ** 2 * 1.6; break;
      case 'pop': v = tone(260 + 700 * Math.exp(-t * 40)) * Math.exp(-t * 28) * 0.9; break;
      case 'click': v = noise() * Math.exp(-t * 220) * 0.7; break;
      case 'ding': v = (tone(1320) + 0.4 * Math.sin(phase * 2.76)) * Math.exp(-t * 3.5) * 0.5; break;
      case 'riser': v = (tone(110 * Math.pow(8, u)) * 0.5 + noise() * 0.15 * u) * u * u * 0.9; break;
      case 'boom': low += (noise() - low) * 0.01; v = (tone(38 + 70 * Math.exp(-t * 12)) * 0.9 + low * 2) * Math.exp(-t * 2.6); break;
      case 'beep': v = tone(880) * Math.min(1, t * 200, (length.beep - t) * 200) * 0.5; break;
      case 'shutter': v = noise() * (Math.exp(-t * 90) + (t > 0.09 ? Math.exp(-(t - 0.09) * 120) : 0)) * 0.6; break;
    }
    out[i] = Math.max(-1, Math.min(1, v));
  }
  return [out, out.slice()];
}
