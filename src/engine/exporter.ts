/** Render the timeline to a file with the browser's encoders. */
import {
  AudioSample, AudioSampleSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output, QUALITY_HIGH, QUALITY_MEDIUM, QUALITY_VERY_HIGH,
  StreamTarget, WebMOutputFormat, canEncodeAudio, canEncodeVideo, type AudioCodec, type VideoCodec,
} from 'mediabunny';
import { Mixer } from '../core/audio/mixer.ts';
import { pcm16, wavHeader } from '../core/audio/wav.ts';
import { projectDuration } from '../core/edit.ts';
import { TICKS, fpsValue, frameTicks } from '../core/time.ts';
import type { Project } from '../core/types.ts';
import { pcm } from './media.ts';
import { Renderer } from './renderer.ts';

const RATE = 48000;

export interface ExportOptions {
  format: 'mp4' | 'webm' | 'wav';
  /** Output height; width follows the project shape. */
  height?: number;
  quality: 'medium' | 'high' | 'max';
  /** Ticks; the whole timeline if left out. */
  start?: number;
  end?: number;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

export interface Exported {
  blob: Blob;
  name: string;
  details: string;
}

export interface Plan {
  container: 'mp4' | 'webm';
  video: VideoCodec;
  audio: AudioCodec;
  width: number;
  height: number;
  note: string;
}

const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);

/** Choose codecs this browser can actually encode. */
export async function planExport(p: Project, format: 'mp4' | 'webm', wantedHeight?: number): Promise<Plan> {
  const height = even(wantedHeight ?? p.height);
  const width = even((height * p.width) / p.height);
  const first = async <T extends string>(list: T[], can: (c: T) => Promise<boolean>) => {
    for (const codec of list) if (await can(codec)) return codec;
    return null;
  };
  const video = (list: VideoCodec[]) => first(list, (c) => canEncodeVideo(c, { width, height }));
  const audio = (list: AudioCodec[]) => first(list, (c) => canEncodeAudio(c, { numberOfChannels: 2, sampleRate: RATE }));
  let note = '';
  if (format === 'mp4') {
    const v = await video(['avc', 'hevc']);
    if (v) {
      const a = await audio(['aac', 'opus']);
      if (!a) throw new Error('This browser cannot encode audio');
      if (a === 'opus') note = 'This browser has no AAC encoder, so the MP4 uses Opus audio. Some players will not play it.';
      return { container: 'mp4', video: v, audio: a, width, height, note };
    }
    note = 'This browser cannot encode H.264, so the export is WebM.';
  }
  const v = await video(['vp9', 'vp8', 'av1']);
  const a = await audio(['opus', 'vorbis']);
  if (!v || !a) throw new Error('This browser cannot encode video. Try Chrome, Edge or Brave.');
  return { container: 'webm', video: v, audio: a, width, height, note };
}

/** A file in the origin's private storage to stream into, so long exports don't sit in memory. */
async function scratchFile(name: string) {
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('exports', { create: true });
    for await (const key of (dir as unknown as { keys(): AsyncIterable<string> }).keys()) await dir.removeEntry(key).catch(() => {});
    const handle = await dir.getFileHandle(`${Date.now()}-${name}`, { create: true });
    return { handle, writable: await handle.createWritable() };
  } catch {
    return null;
  }
}

const safeName = (name: string) => name.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim() || 'bumva';

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
}

async function exportWav(p: Project, start: number, frames: number, o: ExportOptions): Promise<Exported> {
  const mixer = new Mixer(pcm, RATE);
  const parts: BlobPart[] = [wavHeader(frames, RATE)];
  for (let done = 0; done < frames; done += RATE) {
    throwIfAborted(o.signal);
    parts.push(pcm16(await mixer.render(p, start + done, Math.min(RATE, frames - done))));
    o.onProgress?.(done / frames);
  }
  return { blob: new Blob(parts, { type: 'audio/wav' }), name: `${safeName(p.name)}.wav`, details: '48 kHz 16-bit stereo' };
}

export async function exportProject(p: Project, o: ExportOptions): Promise<Exported> {
  const start = o.start ?? 0;
  const end = o.end ?? projectDuration(p);
  if (end <= start) throw new Error('The timeline is empty');
  const duration = (end - start) / TICKS;
  const startSample = Math.round((start / TICKS) * RATE);
  const totalSamples = Math.round(duration * RATE);
  if (o.format === 'wav') return exportWav(p, startSample, totalSamples, o);

  const plan = await planExport(p, o.format, o.height);
  const name = `${safeName(p.name)}.${plan.container}`;
  const scratch = await scratchFile(name);
  const target = scratch ? new StreamTarget(scratch.writable as unknown as WritableStream, { chunked: true }) : new BufferTarget();
  const output = new Output({
    format: plan.container === 'mp4' ? new Mp4OutputFormat({ fastStart: scratch ? false : 'in-memory' }) : new WebMOutputFormat(),
    target,
  });
  const canvas = new OffscreenCanvas(plan.width, plan.height);
  const renderer = new Renderer(canvas);
  const bitrate = o.quality === 'max' ? QUALITY_VERY_HIGH : o.quality === 'high' ? QUALITY_HIGH : QUALITY_MEDIUM;
  const video = new CanvasSource(canvas, { codec: plan.video, bitrate, keyFrameInterval: 2 });
  const audio = new AudioSampleSource({ codec: plan.audio, bitrate: o.quality === 'medium' ? 128_000 : 192_000 });
  output.addVideoTrack(video, { frameRate: fpsValue(p.fps) });
  output.addAudioTrack(audio);
  const mixer = new Mixer(pcm, RATE);
  try {
    await output.start();
    const step = frameTicks(p.fps);
    const frames = Math.max(1, Math.round((end - start) / step));
    let sample = 0;
    const audioUpTo = async (seconds: number) => {
      while (sample < totalSamples && sample / RATE <= seconds) {
        const n = Math.min(4800, totalSamples - sample);
        const block = await mixer.render(p, startSample + sample, n);
        const data = new Float32Array(n * 2);
        data.set(block[0]);
        data.set(block[1], n);
        const chunk = new AudioSample({ data, format: 'f32-planar', numberOfChannels: 2, sampleRate: RATE, timestamp: sample / RATE });
        await audio.add(chunk);
        chunk.close();
        sample += n;
      }
    };
    for (let i = 0; i < frames; i++) {
      throwIfAborted(o.signal);
      await renderer.render(p, Math.round(start + i * step), plan.width, plan.height);
      if (renderer.missing.size) throw new Error('Some media is missing. Relink it before exporting.');
      const timestamp = (i * step) / TICKS;
      await video.add(timestamp, step / TICKS);
      await audioUpTo(timestamp + 0.5);
      if (i % 5 === 0) o.onProgress?.(i / frames);
    }
    await audioUpTo(duration);
    await output.finalize();
  } catch (error) {
    await output.cancel().catch(() => {});
    throw error;
  } finally {
    await renderer.dispose();
  }
  o.onProgress?.(1);
  const type = `video/${plan.container}`;
  const blob = scratch
    ? new Blob([await scratch.handle.getFile()], { type })
    : new Blob([(target as BufferTarget).buffer!], { type });
  return { blob, name, details: `${plan.width}×${plan.height}, ${plan.video.toUpperCase()} + ${plan.audio.toUpperCase()}${plan.note ? `. ${plan.note}` : ''}` };
}
