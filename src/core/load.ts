/** Project files are untrusted input: rebuild them field by field from defaults. */
import { defaultColor, defaultEffect, defaultText, newClip, newProject, newTrack } from './defaults.ts';
import { defaultShape } from './design.ts';
import { sortTrack } from './edit.ts';
import type { FaceBox } from './faces.ts';
import { uid } from './id.ts';
import type { Asset, Clip, Project, Track } from './types.ts';

type Json = Record<string, any>;

const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, fallback: number, min = -1e15, max = 1e15) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback);
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObj) : []);

/** Keep values whose type matches the default's. */
function like<T>(base: T, value: unknown): T {
  if (Array.isArray(base)) return (Array.isArray(value) ? value : base) as T;
  if (isObj(base)) {
    const out: Json = { ...base };
    if (isObj(value)) for (const key of Object.keys(base)) out[key] = like((base as Json)[key], value[key]);
    return out as T;
  }
  return (typeof value === typeof base && (typeof value !== 'number' || Number.isFinite(value)) ? value : base) as T;
}

function clip(raw: Json): Clip | null {
  const type = ['media', 'text', 'shape', 'sticker', 'solid', 'caption'].includes(raw.type) ? (raw.type as Clip['type']) : null;
  const duration = Math.round(num(raw.duration, 0, 0));
  if (!type || duration <= 0) return null;
  const base = newClip({ type, start: Math.round(num(raw.start, 0, 0)), duration });
  const out = like(base, raw);
  out.duration = duration;
  out.start = base.start;
  out.id = typeof raw.id === 'string' ? raw.id : uid('clip');
  out.offset = Math.round(num(raw.offset, 0, 0));
  out.speed = num(raw.speed, 1, 0.01, 100);
  out.color = like(defaultColor(), raw.color);
  if (typeof raw.assetId === 'string') out.assetId = raw.assetId;
  if (type === 'text' || type === 'caption') out.text = like(defaultText(''), raw.text);
  if (type === 'shape') out.shape = like(defaultShape('rect'), raw.shape);
  if (type === 'sticker') out.sticker = like({ id: 'spark', color: '#ffd43b', size: 200 }, raw.sticker);
  if (type === 'solid') out.solid = like({ color: '#111827', color2: '' }, raw.solid);
  if (isObj(raw.chroma)) out.chroma = like({ color: '#00ff00', similarity: 0.35, smoothness: 0.1, spill: 0.5 }, raw.chroma);
  for (const key of ['animIn', 'animOut', 'animLoop'] as const) if (isObj(raw[key])) out[key] = like({ id: 'fade', duration: 1 }, raw[key]);
  if (isObj(raw.transition)) out.transition = like({ type: 'crossfade', duration: 1 }, raw.transition);
  if (Array.isArray(raw.words)) out.words = list(raw.words).map((w) => like({ text: '', start: 0, end: 0 }, w));
  out.keyframes = {};
  if (isObj(raw.keyframes)) {
    for (const key of ['x', 'y', 'scale', 'rotation', 'opacity', 'volume', 'exposure', 'contrast', 'saturation', 'temperature', 'tint', 'blur'] as const) {
      const frames = list(raw.keyframes[key]).map((k) => like({ t: 0, v: 0, ease: 'linear' as const }, k)).sort((a, b) => a.t - b.t);
      if (frames.length) out.keyframes[key] = frames;
    }
  }
  return out;
}

export function loadProjectData(value: unknown): Project {
  if (!isObj(value) || value.version !== 1 || !Array.isArray(value.tracks)) throw new Error('This is not a Bumva project file');
  const base = newProject();
  const out = like(base, value);
  out.width = Math.round(num(value.width, 1920, 16, 7680));
  out.height = Math.round(num(value.height, 1080, 16, 7680));
  out.fps = { num: num(value.fps?.num, 30, 1, 240000), den: num(value.fps?.den, 1, 1, 1001) };
  out.sampleRate = 48000;
  out.assets = {};
  if (isObj(value.assets)) {
    for (const [id, raw] of Object.entries(value.assets)) {
      if (!isObj(raw) || !['video', 'audio', 'image'].includes(raw.kind) || id === '__proto__') continue;
      const asset: Asset = like({ id, kind: raw.kind, name: 'media', duration: 0, width: 0, height: 0, fps: 0, hasVideo: false, hasAudio: false, size: 0, mime: '' } as Asset, raw);
      asset.id = id;
      if (Array.isArray(raw.transcript)) asset.transcript = list(raw.transcript).map((w) => like({ text: '', start: 0, end: 0 }, w));
      if (Array.isArray(raw.faces)) {
        asset.faces = list(raw.faces).map((f) => ({
          t: num(f.t, 0),
          boxes: (Array.isArray(f.boxes) ? f.boxes : []).filter((b: unknown): b is FaceBox => Array.isArray(b) && b.length === 4 && b.every((v) => Number.isFinite(v))),
        })).sort((a, b) => a.t - b.t);
      }
      if (typeof raw.videoCodec === 'string') asset.videoCodec = raw.videoCodec;
      if (typeof raw.audioCodec === 'string') asset.audioCodec = raw.audioCodec;
      out.assets[id] = asset;
    }
  }
  out.tracks = list(value.tracks).map((raw) => {
    const kind = ['video', 'audio', 'caption'].includes(raw.kind) ? (raw.kind as Track['kind']) : 'video';
    const track = like(newTrack(kind, 'Track'), raw);
    track.kind = kind;
    track.effects = list(raw.effects).filter((e) => ['eq', 'compressor', 'limiter', 'reverb', 'delay', 'gate', 'declick'].includes(e.type)).map((e) => like(defaultEffect(e.type), e));
    track.clips = list(raw.clips).map(clip).filter((c): c is Clip => c !== null);
    sortTrack(track);
    // Drop anything that would overlap.
    let end = 0;
    track.clips = track.clips.filter((c) => {
      if (c.start < end) return false;
      end = c.start + c.duration;
      return true;
    });
    return track;
  });
  out.markers = list(value.markers).map((m) => like({ id: uid('mark'), t: 0, label: '', color: '#ffb020' }, m));
  out.luts = {};
  if (isObj(value.luts)) {
    for (const [id, raw] of Object.entries(value.luts)) {
      if (!isObj(raw) || id === '__proto__' || typeof raw.data !== 'string') continue;
      const size = Math.round(num(raw.size, 0, 0, 65));
      if (size >= 2 && atob(raw.data).length === size ** 3 * 3) out.luts[id] = { id, name: String(raw.name ?? 'LUT'), size, data: raw.data };
    }
  }
  return out;
}
