/** Imported files: probing, decoding, thumbnails, waveforms, analysis and PCM. */
import { ALL_FORMATS, AudioSampleSink, BlobSource, Input, VideoSampleSink, type InputAudioTrack, type InputVideoTrack, type VideoSample } from 'mediabunny';
import { denoise, FFT_SIZE, noiseProfile } from '../core/audio/denoise.ts';
import type { Stereo } from '../core/audio/dsp.ts';
import type { PcmSource } from '../core/audio/mixer.ts';
import { uid } from '../core/id.ts';
import type { Analysis } from '../core/smartcut.ts';
import { sec, toSec } from '../core/time.ts';
import type { Asset } from '../core/types.ts';

export interface Media {
  id: string;
  file: Blob;
  name: string;
  input?: Input;
  video?: InputVideoTrack;
  audio?: InputAudioTrack;
  image?: ImageBitmap;
  thumbs?: Promise<string[]>;
  peaks?: Promise<Float32Array>;
  noise?: Promise<Float32Array>;
}

export const PEAKS_PER_SECOND = 100;
const CHUNK = 48000;

const library = new Map<string, Media>();
const chunks = new Map<string, Promise<Stereo>>();

export const getMedia = (id: string): Media | undefined => library.get(id);

export function removeMedia(id: string): void {
  library.get(id)?.input?.dispose();
  library.delete(id);
  for (const key of chunks.keys()) if (key.startsWith(`${id}:`)) chunks.delete(key);
}

export function clearMedia(): void {
  for (const id of [...library.keys()]) removeMedia(id);
}

const isImage = (file: Blob, name: string) => file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/i.test(name);

async function svgBitmap(file: Blob): Promise<ImageBitmap> {
  const url = URL.createObjectURL(file.type ? file : new Blob([file], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = new OffscreenCanvas(img.naturalWidth || 1024, img.naturalHeight || 1024);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.transferToImageBitmap();
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Open a file and describe it. Pass `id` to reattach a known asset. */
export async function openMedia(file: Blob, name: string, id = uid('asset')): Promise<Asset> {
  const base = { id, name, size: file.size, mime: file.type };
  if (isImage(file, name)) {
    const image = /svg/i.test(file.type) || /\.svg$/i.test(name) ? await svgBitmap(file) : await createImageBitmap(file);
    library.set(id, { id, file, name, image });
    return { ...base, kind: 'image', duration: 0, width: image.width, height: image.height, fps: 0, hasVideo: true, hasAudio: false };
  }
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    if (!(await input.canRead())) throw new Error(`${name}: not a format Bumva can read`);
    let video = (await input.getPrimaryVideoTrack()) ?? undefined;
    let audio = (await input.getPrimaryAudioTrack()) ?? undefined;
    const videoCodec = video ? ((await video.getCodec()) ?? undefined) : undefined;
    const audioCodec = audio ? ((await audio.getCodec()) ?? undefined) : undefined;
    const problems: string[] = [];
    if (video && !(await video.canDecode())) {
      problems.push(`video (${videoCodec ?? 'unknown codec'})`);
      video = undefined;
    }
    if (audio && !(await audio.canDecode())) {
      problems.push(`audio (${audioCodec ?? 'unknown codec'})`);
      audio = undefined;
    }
    if (!video && !audio) throw new Error(`${name}: this browser cannot decode its ${problems.join(' or ') || 'contents'}`);
    const duration = await input.computeDuration();
    let fps = 0;
    if (video) fps = (await video.computePacketStats(60)).averagePacketRate;
    library.set(id, { id, file, name, input, video, audio });
    return {
      ...base, kind: video ? 'video' : 'audio', duration: sec(duration),
      width: video ? await video.getDisplayWidth() : 0, height: video ? await video.getDisplayHeight() : 0,
      fps: Math.round(fps * 1000) / 1000, hasVideo: Boolean(video), hasAudio: Boolean(audio), videoCodec, audioCodec,
    };
  } catch (error) {
    input.dispose();
    throw error;
  }
}

/** A frame as something drawable upright. */
export function frameImage(sample: VideoSample): { image: VideoFrame | OffscreenCanvas; width: number; height: number; close: () => void } {
  const width = sample.displayWidth;
  const height = sample.displayHeight;
  if (!sample.rotation && !sample.flip) {
    const frame = sample.toVideoFrame();
    return { image: frame, width, height, close: () => frame.close() };
  }
  const canvas = new OffscreenCanvas(width, height);
  sample.draw(canvas.getContext('2d')!, 0, 0, width, height);
  return { image: canvas, width, height, close: () => {} };
}

export function thumbnails(media: Media, asset: Asset, count = 12): Promise<string[]> {
  media.thumbs ??= (async () => {
    const height = 54;
    const width = Math.max(1, Math.round((height * asset.width) / Math.max(1, asset.height)));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d')!;
    const out: string[] = [];
    if (media.image) {
      ctx.drawImage(media.image, 0, 0, width, height);
      return [canvas.toDataURL('image/webp', 0.7)];
    }
    if (!media.video) return out;
    const duration = toSec(asset.duration);
    const times = Array.from({ length: count }, (_, i) => (duration * (i + 0.1)) / count);
    for await (const sample of new VideoSampleSink(media.video).samplesAtTimestamps(times)) {
      if (!sample) continue;
      sample.draw(ctx, 0, 0, width, height);
      sample.close();
      out.push(canvas.toDataURL('image/webp', 0.7));
    }
    return out;
  })().catch(() => []);
  return media.thumbs;
}

/** Peak level per slot over the whole file. */
async function scanPeaks(track: InputAudioTrack, duration: number, perSecond: number, onProgress?: (p: number) => void): Promise<Float32Array> {
  const out = new Float32Array(Math.max(1, Math.ceil(duration * perSecond)));
  let buffer = new Float32Array(0);
  for await (const sample of new AudioSampleSink(track).samples()) {
    const frames = sample.numberOfFrames;
    if (buffer.length < frames) buffer = new Float32Array(frames);
    for (let ch = 0; ch < Math.min(2, sample.numberOfChannels); ch++) {
      sample.copyTo(buffer, { planeIndex: ch, format: 'f32-planar' });
      for (let i = 0; i < frames; i++) {
        const slot = Math.floor((sample.timestamp + i / sample.sampleRate) * perSecond);
        if (slot >= 0 && slot < out.length) out[slot] = Math.max(out[slot]!, Math.abs(buffer[i]!));
      }
    }
    onProgress?.(sample.timestamp / duration);
    sample.close();
  }
  return out;
}

export function peaks(media: Media, asset: Asset): Promise<Float32Array> {
  media.peaks ??= media.audio
    ? scanPeaks(media.audio, toSec(asset.duration), PEAKS_PER_SECOND).catch(() => new Float32Array(0))
    : Promise.resolve(new Float32Array(0));
  return media.peaks;
}

/** Loudness and motion curves for smart cutting. */
export async function analyse(assetId: string, asset: Asset, rate: number, withMotion: boolean, onProgress: (p: number) => void): Promise<Analysis> {
  const media = library.get(assetId);
  if (!media) throw new Error('The media file is missing. Relink it first.');
  const duration = toSec(asset.duration);
  const share = withMotion && media.video ? 0.3 : 1;
  const loudness = media.audio ? await scanPeaks(media.audio, duration, rate, (p) => onProgress(p * share)) : new Float32Array(Math.ceil(duration * rate));
  let motion: Float32Array | undefined;
  if (withMotion && media.video) {
    motion = new Float32Array(loudness.length);
    const canvas = new OffscreenCanvas(96, 54);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    let previous: Uint8Array | null = null;
    let lastSlot = -1;
    for await (const sample of new VideoSampleSink(media.video).samples()) {
      const slot = Math.min(motion.length - 1, Math.floor(sample.timestamp * rate));
      if (slot === lastSlot || slot < 0) {
        sample.close();
        continue;
      }
      sample.draw(ctx, 0, 0, 96, 54);
      sample.close();
      const data = ctx.getImageData(0, 0, 96, 54).data;
      const gray = new Uint8Array(96 * 54);
      for (let i = 0; i < gray.length; i++) gray[i] = (data[i * 4]! * 54 + data[i * 4 + 1]! * 183 + data[i * 4 + 2]! * 19) >> 8;
      let changed = 0;
      if (previous) for (let i = 0; i < gray.length; i++) if (Math.abs(gray[i]! - previous[i]!) > 12) changed++;
      // Fill skipped slots so low frame rate sources have no holes.
      motion.fill(changed / gray.length, lastSlot + 1, slot + 1);
      previous = gray;
      lastSlot = slot;
      onProgress(share + (1 - share) * (slot / motion.length));
    }
  }
  onProgress(1);
  return { rate, loudness, motion };
}

/** One second of source audio at 48 kHz. */
async function decodeChunk(media: Media, index: number): Promise<Stereo> {
  const out: Stereo = [new Float32Array(CHUNK), new Float32Array(CHUNK)];
  if (!media.audio) return out;
  let scratch = new Float32Array(0);
  for await (const sample of new AudioSampleSink(media.audio).samples(Math.max(0, index - 0.05), index + 1.02)) {
    const frames = sample.numberOfFrames;
    const rate = sample.sampleRate;
    if (scratch.length < frames) scratch = new Float32Array(frames);
    // Output samples covered by this packet.
    const first = Math.max(0, Math.ceil((sample.timestamp - index) * CHUNK - 1e-6));
    const last = Math.min(CHUNK, Math.ceil((sample.timestamp + frames / rate - index) * CHUNK - 1e-6));
    for (let ch = 0; ch < 2; ch++) {
      sample.copyTo(scratch, { planeIndex: Math.min(ch, sample.numberOfChannels - 1), format: 'f32-planar' });
      for (let i = first; i < last; i++) {
        const pos = (index + i / CHUNK - sample.timestamp) * rate;
        const k = Math.max(0, Math.floor(pos));
        const u = Math.max(0, pos - k);
        out[ch]![i] = (scratch[k] ?? 0) * (1 - u) + (scratch[Math.min(frames - 1, k + 1)] ?? 0) * u;
      }
    }
    sample.close();
  }
  return out;
}

function chunk(media: Media, index: number): Promise<Stereo> {
  const key = `${media.id}:${index}`;
  let hit = chunks.get(key);
  if (hit) chunks.delete(key);
  else hit = decodeChunk(media, index);
  chunks.set(key, hit);
  if (chunks.size > 90) chunks.delete(chunks.keys().next().value!);
  return hit;
}

async function readRaw(media: Media, start: number, frames: number): Promise<Stereo> {
  const out: Stereo = [new Float32Array(frames), new Float32Array(frames)];
  const from = Math.max(0, start);
  for (let index = Math.floor(from / CHUNK); index * CHUNK < start + frames; index++) {
    const data = await chunk(media, index);
    const a = Math.max(from, index * CHUNK);
    const b = Math.min(start + frames, (index + 1) * CHUNK);
    for (let ch = 0; ch < 2; ch++) out[ch]!.set(data[ch]!.subarray(a - index * CHUNK, b - index * CHUNK), a - start);
  }
  return out;
}

async function profile(media: Media): Promise<Float32Array> {
  media.noise ??= (async () => {
    const seconds = Math.min(30, Math.max(1, Math.floor((await media.input?.computeDuration()) ?? 1)));
    const mono = new Float32Array(seconds * CHUNK);
    const data = await readRaw(media, 0, mono.length);
    for (let i = 0; i < mono.length; i++) mono[i] = (data[0][i]! + data[1][i]!) / 2;
    return noiseProfile(mono);
  })();
  return media.noise;
}

export const pcm: PcmSource = {
  async read(assetId, start, frames, amount) {
    const media = library.get(assetId);
    if (!media?.audio) return [new Float32Array(frames), new Float32Array(frames)];
    if (amount <= 0) return readRaw(media, start, frames);
    const noise = await profile(media);
    const cleaned = denoise(await readRaw(media, start - FFT_SIZE, frames + FFT_SIZE * 2), noise, amount);
    return [cleaned[0].subarray(FFT_SIZE, FFT_SIZE + frames), cleaned[1].subarray(FFT_SIZE, FFT_SIZE + frames)];
  },
};

/** Whole audio track as 16 kHz mono for speech recognition. */
export async function speechAudio(assetId: string, asset: Asset): Promise<Float32Array> {
  const media = library.get(assetId);
  if (!media?.audio) throw new Error('This media has no audio');
  const total = Math.ceil(toSec(asset.duration) * 16000);
  const out = new Float32Array(total);
  for (let s = 0; s * 16000 < total; s++) {
    const [l, r] = await decodeChunk(media, s);
    // 48 kHz -> 16 kHz: average each group of three.
    for (let i = 0; i < 16000 && s * 16000 + i < total; i++) {
      out[s * 16000 + i] = (l[i * 3]! + l[i * 3 + 1]! + l[i * 3 + 2]! + r[i * 3]! + r[i * 3 + 1]! + r[i * 3 + 2]!) / 6;
    }
  }
  return out;
}
