import { describe, expect, it } from 'vitest';
import { Declick, DECLICK_DELAY } from '../../src/core/audio/declick.ts';
import { makeEffect, type Stereo } from '../../src/core/audio/dsp.ts';
import { defaultEffect } from '../../src/core/defaults.ts';

const RATE = 48000;
const tone = (n: number): Float32Array =>
  Float32Array.from({ length: n }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / RATE) + 0.1 * Math.sin((2 * Math.PI * 1320 * i) / RATE));

/** SNR of `out` against `ref` delayed by the effect, after the first 20 ms. */
function snrDb(ref: Float32Array, out: Float32Array): number {
  let s = 0;
  let e = 0;
  for (let i = 960 + DECLICK_DELAY; i < out.length; i++) {
    s += ref[i - DECLICK_DELAY]! ** 2;
    e += (out[i]! - ref[i - DECLICK_DELAY]!) ** 2;
  }
  return 10 * Math.log10(s / e);
}

function run(fx: Declick, x: Float32Array, block: number): Float32Array {
  const out = new Float32Array(x.length);
  for (let s = 0; s < x.length; s += block) {
    const b: Stereo = [x.slice(s, s + block), x.slice(s, s + block)];
    fx.process(b);
    out.set(b[0], s);
  }
  return out;
}

describe('Clean vinyl/tape effect', () => {
  const x = tone(RATE * 2);

  it('is listed and built like the other effects', () => {
    expect(makeEffect(defaultEffect('declick'), RATE)[0]).toBeInstanceOf(Declick);
  });

  it('gives the same output whatever the block size', () => {
    const a = run(new Declick(RATE), x, 128);
    const b = run(new Declick(RATE), x, 1000);
    expect(Math.max(...a.map((v, i) => Math.abs(v - b[i]!)))).toBeLessThan(1e-6);
  });

  it('leaves a clean tone alone, delayed by DECLICK_DELAY', () => {
    expect(snrDb(x, run(new Declick(RATE), x, 512))).toBeGreaterThan(25);
  });

  it('takes clicks out', () => {
    const clicky = x.slice();
    const near = new Uint8Array(x.length); // 2 ms around each click, in output time
    for (let i = RATE / 4; i < clicky.length - DECLICK_DELAY - 96; i += RATE / 5) {
      clicky[i]! += 0.8;
      near.fill(1, i + DECLICK_DELAY - 96, i + DECLICK_DELAY + 96);
    }
    const out = run(new Declick(RATE), clicky, 512);
    let before = 0;
    let after = 0;
    for (let i = DECLICK_DELAY; i < out.length; i++)
      if (near[i]) {
        before += (clicky[i - DECLICK_DELAY]! - x[i - DECLICK_DELAY]!) ** 2;
        after += (out[i]! - x[i - DECLICK_DELAY]!) ** 2;
      }
    // the error left around the clicks is at least 6 dB below the clicks themselves
    expect(10 * Math.log10(before / after)).toBeGreaterThan(6);
  });
});
