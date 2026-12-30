/** Longer actions shared by panels, shortcuts and the agent API. */
import { LoudnessMeter } from '../core/audio/loudness.ts';
import { Mixer } from '../core/audio/mixer.ts';
import { synth, type Sfx } from '../core/audio/sfx.ts';
import { pcm16, wavHeader } from '../core/audio/wav.ts';
import { findClip, projectDuration, type Range } from '../core/edit.ts';
import { quietRanges, toTimeline, type CutOptions } from '../core/smartcut.ts';
import { TICKS, fpsValue, toSec } from '../core/time.ts';
import { findFaces } from '../ai/faces.ts';
import { transcribe } from '../ai/transcribe.ts';
import { analyse, getMedia, pcm, speechAudio } from '../engine/media.ts';
import { exportProject, type ExportOptions } from '../engine/exporter.ts';
import { download, exec, get, importFile, run, toast, withJob } from './app.ts';

const seconds = (r: Range) => ({ start: toSec(r.start), end: toSec(r.end) });

/** Quiet parts of a clip as timeline ranges in ticks. */
export async function findQuiet(clipId: string, options: CutOptions, report: (f: number) => void = () => {}): Promise<Range[]> {
  const p = get().project;
  const clip = findClip(p, clipId)?.clip;
  const asset = clip?.assetId ? p.assets[clip.assetId] : undefined;
  if (!clip || !asset || asset.kind === 'image') throw new Error('Pick a video or audio clip');
  const rate = fpsValue(p.fps);
  const analysis = await analyse(asset.id, asset, rate, options.method !== 'audio', report);
  return toTimeline(clip, quietRanges(analysis, options));
}

/** Cut or speed up ranges (ticks) across the timeline. */
export function applyRanges(ranges: Range[], factor?: number): void {
  if (!ranges.length) return;
  if (factor) exec('range.speed', { ranges: ranges.map(seconds), factor });
  else exec('range.delete', { ranges: ranges.map(seconds) });
}

/** Transcribe media and store word timings on the asset. */
export async function transcribeAsset(assetId: string, model: string, language: string, report: (f: number, label?: string) => void, signal?: AbortSignal): Promise<number> {
  const asset = get().project.assets[assetId];
  if (!asset?.hasAudio) throw new Error('That media has no sound');
  report(0, 'Reading the audio');
  const audio = await speechAudio(assetId, asset);
  const words = await transcribe({ audio, model, language }, (label, f) => report(f, label), signal);
  exec('asset.setTranscript', { assetId, words });
  return words.length;
}

/** Find the faces in a clip's media, unless that is done already, and hide them in this clip. */
export async function blurFaces(clipId: string): Promise<void> {
  const assetId = findClip(get().project, clipId)?.clip.assetId;
  if (!assetId) return;
  await withJob('Finding faces', async (report, signal) => {
    if (!get().project.assets[assetId]?.faces) {
      const media = getMedia(assetId);
      if (!media) throw new Error('The media file is missing. Relink it first.');
      const frames = await findFaces({ file: media.file, image: Boolean(media.image) }, (f) => report(f), signal);
      if (!frames.some((f) => f.boxes.length)) throw new Error('No faces found, so nothing is blurred');
      exec('asset.setFaces', { assetId, frames });
    }
    run('clip.set', { clipId, patch: { faceBlur: true } });
    toast('Faces are blurred. Watch the whole clip before you share it: a face can be missed.');
  });
}

export async function addSound(name: Sfx): Promise<void> {
  const audio = synth(name);
  const file = new Blob([wavHeader(audio[0].length, 48000), pcm16(audio)], { type: 'audio/wav' });
  const existing = Object.values(get().project.assets).find((a) => a.name === `${name}.wav`);
  const asset = existing ?? (await importFile(file, `${name}.wav`));
  run('clip.add', { assetId: asset.id, start: toSec(get().time) });
  toast(`Added ${name} at the playhead`);
}

/** Integrated loudness of the whole mix in LUFS. */
export async function measureLoudness(report: (f: number) => void, signal?: AbortSignal): Promise<{ lufs: number; peakDb: number }> {
  const p = get().project;
  const total = Math.ceil((projectDuration(p) / TICKS) * 48000);
  if (!total) throw new Error('The timeline is empty');
  const mixer = new Mixer(pcm, 48000);
  const meter = new LoudnessMeter(48000);
  for (let at = 0; at < total; at += 48000) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    meter.push(await mixer.render(p, at, Math.min(48000, total - at)));
    report(at / total);
  }
  return { lufs: meter.integrated(), peakDb: 20 * Math.log10(Math.max(meter.peak, 1e-6)) };
}

export async function exportAndDownload(options: Omit<ExportOptions, 'signal' | 'onProgress'>): Promise<void> {
  await withJob('Exporting', async (report, signal) => {
    const result = await exportProject(get().project, { ...options, signal, onProgress: (f) => report(f) });
    download(result.blob, result.name);
    toast(`Exported ${result.name}: ${result.details}`);
  });
}
