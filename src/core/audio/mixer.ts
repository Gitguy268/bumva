/** One mixer for preview and export: project in, stereo blocks out. */
import { clipEnd } from '../edit.ts';
import { valueAt } from '../keyframes.ts';
import { TICKS } from '../time.ts';
import type { Clip, Project, Track } from '../types.ts';
import { dbToGain, Limiter, makeEffect, type Processor, type Stereo } from './dsp.ts';

export interface PcmSource {
  /** Source audio at the project sample rate. Out-of-range samples are zero. */
  read(assetId: string, start: number, frames: number, denoise: number): Promise<Stereo>;
}

const silent = (n: number): Stereo => [new Float32Array(n), new Float32Array(n)];

interface Voice {
  clip: Clip;
  /** Ticks. The clip sounds from its start to its end plus any transition tail. */
  until: number;
  /** Transition that fades this clip out after its end. */
  tail: number;
}

function voices(p: Project, track: Track): Voice[] {
  const out: Voice[] = [];
  track.clips.forEach((clip, i) => {
    const asset = clip.assetId ? p.assets[clip.assetId] : undefined;
    if (!asset?.hasAudio) return;
    const next = track.clips[i + 1];
    let tail = next?.transition && next.start === clipEnd(clip) ? next.transition.duration : 0;
    // A tail only exists if the source has more after the out point.
    const left = (asset.duration - clip.offset) / clip.speed - clip.duration;
    tail = Math.max(0, Math.min(tail, left));
    out.push({ clip, until: clipEnd(clip) + tail, tail });
  });
  return out;
}

export function audibleTracks(p: Project): Track[] {
  const solo = p.tracks.some((t) => t.solo);
  return p.tracks.filter((t) => t.kind !== 'caption' && !t.muted && (!solo || t.solo));
}

export class Mixer {
  private chains = new Map<string, { key: string; list: Processor[] }>();
  private master: Limiter;
  /** Peak per track of the last block, for meters. */
  levels: Record<string, number> = {};

  constructor(private source: PcmSource, private rate: number) {
    this.master = new Limiter(rate, -0.3, 60);
  }

  private chain(track: Track): Processor[] {
    const key = JSON.stringify(track.effects);
    let entry = this.chains.get(track.id);
    if (!entry || entry.key !== key) {
      entry = { key, list: track.effects.filter((e) => e.enabled).flatMap((e) => makeEffect(e, this.rate)) };
      this.chains.set(track.id, entry);
    }
    return entry.list;
  }

  /** Render `frames` samples starting at sample index `start` of the timeline. */
  async render(p: Project, start: number, frames: number): Promise<Stereo> {
    const out = silent(frames);
    const perSample = TICKS / this.rate;
    const from = start * perSample;
    const to = (start + frames) * perSample;
    for (const track of audibleTracks(p)) {
      const bus = silent(frames);
      for (const { clip, until, tail } of voices(p, track)) {
        if (clip.muted || until <= from || clip.start >= to) continue;
        const first = Math.max(0, Math.ceil((clip.start - from) / perSample - 1e-6));
        const last = Math.min(frames, Math.ceil((until - from) / perSample - 1e-6));
        if (last <= first) continue;
        const srcAt = (i: number) => ((clip.offset + (from + i * perSample - clip.start) * clip.speed) / TICKS) * this.rate;
        const base = Math.floor(srcAt(first));
        const pcm = await this.source.read(clip.assetId!, base, Math.ceil(srcAt(last - 1)) - base + 2, clip.denoise);
        const animated = Boolean(clip.keyframes.volume?.length);
        const fixed = dbToGain(clip.volume);
        const panL = Math.min(1, 1 - clip.pan);
        const panR = Math.min(1, 1 + clip.pan);
        const fadeIn = Math.max(clip.fadeIn, clip.transition?.duration ?? 0);
        for (let i = first; i < last; i++) {
          const t = from + i * perSample - clip.start;
          let gain = animated ? dbToGain(valueAt(clip, 'volume', t)) : fixed;
          if (fadeIn > 0 && t < fadeIn) gain *= Math.sin((Math.max(0, t) / fadeIn) * (Math.PI / 2));
          if (clip.fadeOut > 0 && t > clip.duration - clip.fadeOut) gain *= Math.max(0, (clip.duration - t) / clip.fadeOut);
          if (tail > 0 && t > clip.duration) gain *= Math.cos(((t - clip.duration) / tail) * (Math.PI / 2));
          const pos = srcAt(i) - base;
          const k = Math.floor(pos);
          const u = pos - k;
          bus[0][i]! += ((pcm[0][k] ?? 0) * (1 - u) + (pcm[0][k + 1] ?? 0) * u) * gain * panL;
          bus[1][i]! += ((pcm[1][k] ?? 0) * (1 - u) + (pcm[1][k + 1] ?? 0) * u) * gain * panR;
        }
      }
      for (const fx of this.chain(track)) fx.process(bus);
      const g = dbToGain(track.gain);
      const l = g * Math.min(1, 1 - track.pan);
      const r = g * Math.min(1, 1 + track.pan);
      let peak = 0;
      for (let i = 0; i < frames; i++) {
        out[0][i]! += bus[0][i]! * l;
        out[1][i]! += bus[1][i]! * r;
        peak = Math.max(peak, Math.abs(bus[0][i]! * l), Math.abs(bus[1][i]! * r));
      }
      this.levels[track.id] = peak;
    }
    const m = dbToGain(p.masterGain);
    for (const ch of out) for (let i = 0; i < frames; i++) ch[i]! *= m;
    this.master.process(out);
    return out;
  }
}
