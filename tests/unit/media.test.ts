import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { denoise, FFT_SIZE, noiseProfile } from '../../src/core/audio/denoise.ts';
import { biquadCoeffs, Biquad, dbToGain, makeEffect, type Stereo } from '../../src/core/audio/dsp.ts';
import { LoudnessMeter } from '../../src/core/audio/loudness.ts';
import { Mixer, type PcmSource } from '../../src/core/audio/mixer.ts';
import { SFX, synth } from '../../src/core/audio/sfx.ts';
import { pcm16, wavHeader } from '../../src/core/audio/wav.ts';
import { defaultEffect, newProject } from '../../src/core/defaults.ts';
import { History } from '../../src/core/history.ts';
import { captionCues, edl, fcp7xml, fcpxml, otio, parseCaptions, srt, vtt } from '../../src/core/interchange/index.ts';
import { lutBytes, parseCube } from '../../src/core/lut.ts';
import { defaultCutOptions, quietRanges, toTimeline } from '../../src/core/smartcut.ts';
import { sec, TICKS, toSec } from '../../src/core/time.ts';
import type { Asset } from '../../src/core/types.ts';

const RATE = 48000;
const sine = (seconds: number, hz: number, gain: number): Stereo => {
  const x = Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => Math.sin((2 * Math.PI * hz * i) / RATE) * gain);
  return [x, x.slice()];
};
const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
const noisy = (n: number, gain: number) => {
  let seed = 5;
  return Float32Array.from({ length: n }, () => ((seed = (seed * 48271) % 2147483647) / 1073741823 - 1) * gain);
};
const asset: Asset = { id: 'a1', kind: 'video', name: 'talk & take.mp4', duration: sec(10), width: 640, height: 360, fps: 30, hasVideo: true, hasAudio: true, size: 1, mime: 'video/mp4' };
const tone: PcmSource = { read: async (_id, _start, n) => [new Float32Array(n).fill(0.5), new Float32Array(n).fill(0.5)] };

describe('smart cut', () => {
  const level = (spans: [number, number][]) => {
    const rate = 30;
    const loudness = new Float32Array(rate * 10);
    for (const [a, b] of spans) loudness.fill(0.5, a * rate, b * rate);
    return { rate, loudness };
  };
  it('finds the silences with margins', () => {
    const ranges = quietRanges(level([[1, 3], [6, 8]]), defaultCutOptions());
    expect(ranges.map((r) => [+r.start.toFixed(2), +r.end.toFixed(2)])).toEqual([[0, 0.8], [3.2, 5.8], [8.2, 10]]);
  });
  it('ignores blips and short gaps', () => {
    const o = { ...defaultCutOptions(), marginBefore: 0, marginAfter: 0, minClip: 0.5, minCut: 0.5 };
    const a = level([[1, 3]]);
    a.loudness.fill(0, 60, 66);
    a.loudness.fill(0.5, 200, 206);
    expect(quietRanges(a, o)).toEqual([{ start: 0, end: 1 }, { start: 3, end: 10 }]);
  });
  it('maps source ranges through a trimmed, faster clip', () => {
    const h = new History(newProject());
    h.run('asset.add', { asset });
    h.run('clip.add', { assetId: 'a1', offset: 2, duration: 8 });
    h.run('clip.speed', { clipId: h.project.tracks[0]!.clips[0]!.id, speed: 2 });
    const r = toTimeline(h.project.tracks[0]!.clips[0]!, [{ start: 0, end: 4 }]);
    expect([toSec(r[0]!.start), toSec(r[0]!.end)]).toEqual([0, 1]);
  });
});

describe('audio', () => {
  it('filters, compresses and limits', () => {
    const low = sine(1, 50, 0.5);
    new Biquad(biquadCoeffs('highpass', RATE, 1000)).process(low);
    expect(rms(low[0])).toBeLessThan(0.01);
    const loud = sine(1, 440, 0.9);
    for (const fx of makeEffect(defaultEffect('compressor'), RATE)) fx.process(loud);
    expect(rms(loud[0].subarray(RATE / 2))).toBeLessThan(0.3);
    const hot = sine(0.5, 440, 2);
    for (const fx of makeEffect(defaultEffect('limiter'), RATE)) fx.process(hot);
    expect(Math.max(...hot[0])).toBeLessThanOrEqual(dbToGain(-1) + 1e-4);
    for (const type of ['eq', 'reverb', 'delay', 'gate'] as const) {
      const x = sine(0.2, 440, 0.5);
      for (const fx of makeEffect(defaultEffect(type), RATE)) fx.process(x);
      expect(x[0].every(Number.isFinite)).toBe(true);
    }
  });

  it('measures loudness like the reference tone', () => {
    // 997 Hz at -23 dBFS in both channels is -23 LUFS.
    const meter = new LoudnessMeter(RATE);
    meter.push(sine(5, 997, dbToGain(-23)));
    expect(meter.integrated()).toBeCloseTo(-23, 1);
  });

  const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
  it.skipIf(!hasFfmpeg)('agrees with ffmpeg ebur128 on mixed material', () => {
    const parts = [sine(3, 200, 0.4), sine(3, 3000, 0.05), sine(2, 997, 0)];
    const n = parts.reduce((s, p) => s + p[0].length, 0);
    const all: Stereo = [new Float32Array(n), new Float32Array(n)];
    let at = 0;
    for (const p of parts) {
      all[0].set(p[0], at);
      all[1].set(p[1], at);
      at += p[0].length;
    }
    const file = join(mkdtempSync(join(tmpdir(), 'bumva-')), 'a.wav');
    writeFileSync(file, Buffer.concat([wavHeader(n, RATE), pcm16(all)]));
    const log = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
    const reference = Number(/Integrated loudness:\s*I:\s*(-?[\d.]+) LUFS/.exec(log)![1]);
    const meter = new LoudnessMeter(RATE);
    meter.push(all);
    expect(Math.abs(meter.integrated() - reference)).toBeLessThan(0.2);
    execFileSync('rm', [file]);
  });

  it('turns noise down and leaves a tone alone', () => {
    const hiss = noisy(RATE, 0.02);
    const profile = noiseProfile(hiss);
    const x = sine(1, 1000, 0.3)[0].map((v, i) => (i < RATE / 2 ? 0 : v) + hiss[i]!);
    const out = denoise([x, x.slice()], profile, 1)[0];
    expect(rms(out.subarray(FFT_SIZE, RATE / 2 - FFT_SIZE))).toBeLessThan(rms(hiss) * 0.35);
    expect(rms(out.subarray(RATE / 2 + FFT_SIZE, RATE - FFT_SIZE))).toBeGreaterThan(0.19);
  });

  it('mixes clips with gain, fades, mute and solo, the same in any block size', async () => {
    const h = new History(newProject());
    h.run('asset.add', { asset });
    const id = h.run('clip.add', { assetId: 'a1', duration: 2, start: 1 }) as string;
    h.run('clip.set', { clipId: id, patch: { volume: -6, fadeIn: 1 } });
    const whole = await new Mixer(tone, RATE).render(h.project, 0, RATE * 4);
    expect(whole[0][RATE / 2]).toBe(0);
    expect(whole[0][RATE * 2.5]).toBeCloseTo(0.5 * dbToGain(-6), 3);
    expect(whole[0][RATE * 3.5]).toBe(0);
    const pieces = new Mixer(tone, RATE);
    const second = await pieces.render(h.project, RATE * 2, RATE);
    expect(second[0][RATE / 2]).toBeCloseTo(whole[0][RATE * 2.5]!, 4);
    h.run('track.set', { trackId: h.project.tracks[2]!.id, solo: true });
    expect(rms((await new Mixer(tone, RATE).render(h.project, 0, RATE * 4))[0])).toBe(0);
  });

  it('makes every sound effect', () => {
    for (const name of SFX) expect(rms(synth(name)[0])).toBeGreaterThan(0.005);
  });
});

describe('interchange', () => {
  const h = new History(newProject('Cut & <test>'));
  h.run('asset.add', { asset });
  h.run('clip.add', { assetId: 'a1', duration: 2, offset: 1 });
  h.run('clip.add', { assetId: 'a1', duration: 3, offset: 5 });

  it('writes timelines for other editors', () => {
    const seven = fcp7xml(h.project);
    expect(seven).toContain('<name>Cut &amp; &lt;test&gt;</name>');
    expect(seven).toContain('<start>60</start><end>150</end><in>150</in><out>240</out>');
    expect(fcpxml(h.project)).toContain('offset="60/30s" start="150/30s" duration="90/30s"');
    expect(edl(h.project)).toContain('002  AX       B     C        00:00:05:00 00:00:08:00 00:00:02:00 00:00:05:00');
    const json = JSON.parse(otio(h.project));
    expect(json.tracks.children[0].children).toHaveLength(2);
  });

  it.skipIf(spawnSync('xmllint', ['--version']).status !== 0)('writes well-formed XML', () => {
    for (const doc of [fcp7xml(h.project), fcpxml(h.project)]) {
      expect(spawnSync('xmllint', ['--noout', '-'], { input: doc }).status).toBe(0);
    }
  });

  it('round-trips captions', () => {
    const cues = [{ start: TICKS, end: TICKS * 2.5, text: 'Hello' }, { start: TICKS * 3661, end: TICKS * 3662, text: 'two\nlines' }];
    expect(parseCaptions(srt(cues))).toEqual(cues);
    expect(parseCaptions(vtt(cues))).toEqual(cues);
    h.run('captions.set', { cues: [{ start: 1, end: 2, text: 'x' }] });
    expect(captionCues(h.project)).toEqual([{ start: TICKS, end: TICKS * 2, text: 'x' }]);
  });

  it('reads a .cube file and rejects broken ones', () => {
    const rows = [0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((r) => `${r} ${g} ${b}`))).join('\n');
    const lut = parseCube(`TITLE "x"\nLUT_3D_SIZE 2\n${rows}`);
    expect(lut.size).toBe(2);
    expect([...lutBytes(lut.data).slice(3, 6)]).toEqual([255, 0, 0]);
    expect(() => parseCube('LUT_3D_SIZE 2\n0 0 0')).toThrow();
    expect(() => parseCube('hello')).toThrow();
  });
});
