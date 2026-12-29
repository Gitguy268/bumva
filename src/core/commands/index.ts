/**
 * Every edit is a command. The UI, keyboard shortcuts, window.bumva and the MCP
 * bridge all run these, so they cannot disagree. Times are in seconds.
 */
import { produceWithPatches, enablePatches, type Patch } from 'immer';
import { defaultEffect, defaultText, newClip, newTrack, defaultColor } from '../defaults.ts';
import { ANIMATIONS_IN, ANIMATIONS_LOOP, ANIMATIONS_OUT, ASPECTS, LOOKS, SHAPES, STICKERS, TEMPLATES, TRANSITIONS, defaultShape } from '../design.ts';
import * as edit from '../edit.ts';
import { uid } from '../id.ts';
import { valueAt } from '../keyframes.ts';
import { frameTicks, sec, snapToFrame, toSec } from '../time.ts';
import { cuesFromWords, timelineWords } from '../transcript.ts';
import type { Asset, AudioEffect, Clip, Ease, Param, Project, Track, TrackKind, Word } from '../types.ts';
import { validate, type Schema } from './schema.ts';

enablePatches();

type P = Record<string, any>;

export interface Command {
  name: string;
  description: string;
  params: Schema;
  run: (draft: Project, params: P) => unknown;
}

const num = (description: string, minimum?: number, maximum?: number): Schema => ({ type: 'number', description, minimum, maximum });
const str = (description: string, e?: readonly string[]): Schema => ({ type: 'string', description, enum: e });
const bool = (description: string): Schema => ({ type: 'boolean', description });
const obj = (description: string): Schema => ({ type: 'object', description });
const shape = (properties: Record<string, Schema>, required: string[] = []): Schema => ({ type: 'object', properties, required });
const ranges: Schema = { type: 'array', description: 'Time ranges in seconds', items: shape({ start: num('Start', 0), end: num('End', 0) }, ['start', 'end']) };

const PARAMS: Param[] = ['x', 'y', 'scale', 'rotation', 'opacity', 'volume', 'exposure', 'contrast', 'saturation', 'temperature', 'tint', 'blur'];

export const commands: Record<string, Command> = {};

function command(name: string, description: string, params: Schema, run: Command['run']): void {
  commands[name] = { name, description, params, run };
}

/** Assign plain values, merging one level of nested settings objects. */
function merge(target: any, patch: P): void {
  for (const [key, value] of Object.entries(patch)) {
    if (key === '__proto__' || key === 'constructor') continue;
    if (value === null) delete target[key];
    else if (typeof value === 'object' && !Array.isArray(value) && typeof target[key] === 'object' && target[key]) merge(target[key], value);
    else target[key] = value;
  }
}

/** Keep a patch to the same types as what it replaces. */
function checkShape(target: any, patch: P, path: string): void {
  for (const [key, value] of Object.entries(patch)) {
    const current = target?.[key];
    if (value === null || current === undefined) continue;
    if (Array.isArray(current) !== Array.isArray(value) || typeof current !== typeof value) {
      throw new Error(`${path}.${key} has the wrong type`);
    }
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error(`${path}.${key} must be finite`);
    if (typeof value === 'object' && !Array.isArray(value)) checkShape(current, value, `${path}.${key}`);
  }
}

function trackFor(p: Project, kind: TrackKind, start: number, duration: number, preferred?: string): Track {
  if (preferred) {
    const t = edit.mustTrack(p, preferred);
    if (t.locked) throw new Error(`Track "${t.name}" is locked`);
    return t;
  }
  const free = (t: Track) => t.kind === kind && !t.locked && edit.freeSlot(t, start, duration) === start;
  const existing = p.tracks.find(free);
  if (existing) return existing;
  const count = p.tracks.filter((t) => t.kind === kind).length;
  const track = newTrack(kind, `${kind === 'audio' ? 'Audio' : kind === 'video' ? 'Video' : 'Captions'} ${count + 1}`);
  p.tracks.push(track);
  return track;
}

command('project.set', 'Change project settings', shape({
  name: str('Project name'), width: { type: 'integer', minimum: 16, maximum: 7680 }, height: { type: 'integer', minimum: 16, maximum: 7680 },
  fps: shape({ num: num('Numerator', 1), den: num('Denominator', 1) }, ['num', 'den']), background: str('CSS colour'),
  masterGain: num('Master gain in dB', -60, 12), captionStyle: obj('Caption style fields'),
}), (p, a) => {
  const { captionStyle, ...rest } = a;
  Object.assign(p, rest);
  if (captionStyle) {
    checkShape(p.captionStyle, captionStyle, 'captionStyle');
    merge(p.captionStyle, captionStyle);
  }
});

command('project.resize', `Change the frame size and keep layers in place. Presets: ${ASPECTS.map((a) => a.id).join(', ')}`, shape({
  width: { type: 'integer', minimum: 16, maximum: 7680 }, height: { type: 'integer', minimum: 16, maximum: 7680 }, preset: str('Aspect preset', ASPECTS.map((a) => a.id)),
  cover: bool('Make video and images fill the new frame'),
}), (p, a) => {
  const preset = ASPECTS.find((x) => x.id === a.preset);
  const width: number = preset?.width ?? a.width;
  const height: number = preset?.height ?? a.height;
  if (!width || !height) throw new Error('Give a preset or width and height');
  const sx = width / p.width;
  const sy = height / p.height;
  const k = Math.min(width, height) / Math.min(p.width, p.height);
  for (const track of p.tracks) for (const c of track.clips) {
    c.transform.x *= sx;
    c.transform.y *= sy;
    for (const f of c.keyframes.x ?? []) f.v *= sx;
    for (const f of c.keyframes.y ?? []) f.v *= sy;
    if (c.text) for (const key of ['size', 'strokeWidth', 'shadowBlur', 'shadowY', 'backgroundPad', 'backgroundRadius', 'letterSpacing'] as const) c.text[key] *= k;
    if (c.shape) for (const key of ['width', 'height', 'strokeWidth', 'radius'] as const) c.shape[key] *= k;
    if (c.sticker) c.sticker.size *= k;
    if (c.type === 'media' && a.cover !== false) c.fit = 'cover';
  }
  for (const key of ['size', 'strokeWidth', 'shadowBlur', 'backgroundPad', 'backgroundRadius'] as const) p.captionStyle[key] *= k;
  p.width = width;
  p.height = height;
});

command('asset.add', 'Register imported media (used by the importer)', shape({ asset: obj('Asset record') }, ['asset']), (p, a) => {
  const asset = a.asset as Asset;
  if (!asset.id || !['video', 'audio', 'image'].includes(asset.kind)) throw new Error('Invalid asset');
  p.assets[asset.id] = asset;
  return asset.id;
});

command('asset.remove', 'Remove media and every clip that uses it', shape({ assetId: str('Asset id') }, ['assetId']), (p, a) => {
  delete p.assets[a.assetId];
  for (const t of p.tracks) t.clips = t.clips.filter((c) => c.assetId !== a.assetId);
});

command('asset.setTranscript', 'Set word timings (seconds of source time) for media', shape({
  assetId: str('Asset id'), words: { type: 'array', items: shape({ text: str('Word'), start: num('Start', 0), end: num('End', 0) }, ['text', 'start', 'end']) },
}, ['assetId', 'words']), (p, a) => {
  const asset = p.assets[a.assetId];
  if (!asset) throw new Error('No such asset');
  asset.transcript = (a.words as Word[]).map((w) => ({ text: w.text, start: sec(w.start), end: sec(w.end) }));
});

command('asset.setFaces', 'Set where faces are in media: boxes of [left, top, width, height] as fractions of the picture, by source time in seconds. Leave frames out to forget them', shape({
  assetId: str('Asset id'), frames: { type: 'array', items: shape({ t: num('Source time'), boxes: { type: 'array', items: { type: 'array', items: num('Fraction') } } }, ['t', 'boxes']) },
}, ['assetId']), (p, a) => {
  const asset = p.assets[a.assetId];
  if (!asset) throw new Error('No such asset');
  if (!a.frames) {
    delete asset.faces;
    return;
  }
  if (a.frames.some((f: P) => f.boxes.some((b: unknown[]) => b.length !== 4))) throw new Error('A box is [left, top, width, height]');
  asset.faces = a.frames.map((f: P) => ({ t: sec(f.t), boxes: f.boxes })).sort((x: P, y: P) => x.t - y.t);
});

command('track.add', 'Add a track', shape({ kind: str('Kind', ['video', 'audio', 'caption']), name: str('Name') }, ['kind']), (p, a) => {
  const track = newTrack(a.kind, a.name ?? `${a.kind} ${p.tracks.filter((t) => t.kind === a.kind).length + 1}`);
  p.tracks.push(track);
  return track.id;
});

command('track.remove', 'Remove a track and its clips', shape({ trackId: str('Track id') }, ['trackId']), (p, a) => {
  edit.mustTrack(p, a.trackId);
  p.tracks = p.tracks.filter((t) => t.id !== a.trackId);
});

command('track.set', 'Change track settings', shape({
  trackId: str('Track id'), name: str('Name'), muted: bool('Mute'), hidden: bool('Hide picture'), locked: bool('Lock'), solo: bool('Solo'),
  syncLock: bool('Follow ripple edits'), gain: num('Gain dB', -60, 12), pan: num('Pan', -1, 1),
}, ['trackId']), (p, a) => {
  const { trackId, ...rest } = a;
  Object.assign(edit.mustTrack(p, trackId), rest);
});

command('track.setEffects', 'Replace the audio effects on a track', shape({
  trackId: str('Track id'), effects: { type: 'array', items: shape({ type: str('Effect', ['eq', 'compressor', 'limiter', 'reverb', 'delay', 'gate', 'declick']), enabled: bool('On'), params: obj('Parameters') }, ['type']) },
}, ['trackId', 'effects']), (p, a) => {
  edit.mustTrack(p, a.trackId).effects = (a.effects as Partial<AudioEffect>[]).map((e) => {
    const base = defaultEffect(e.type!);
    for (const [k, v] of Object.entries(e.params ?? {})) if (k in base.params && Number.isFinite(v)) base.params[k] = v;
    return { ...base, enabled: e.enabled ?? true };
  });
});

command('clip.add', 'Add media, text, a shape, a sticker or a solid colour to the timeline', shape({
  type: str('Clip type', ['media', 'text', 'shape', 'sticker', 'solid']), assetId: str('Asset id for media'), trackId: str('Track; picked automatically if left out'),
  start: num('Timeline start in seconds; end of the timeline if left out', 0), duration: num('Seconds', 0.01), offset: num('Source in point in seconds', 0),
  text: str('Text content'), style: obj('Text style fields'), shape: str('Shape', SHAPES), sticker: str('Sticker', Object.keys(STICKERS)),
  color: str('Fill colour'), color2: str('Second colour for a gradient'), x: num('Offset from centre, pixels'), y: num('Offset from centre, pixels'), scale: num('Scale', 0.01, 20),
}), (p, a) => {
  const type: Clip['type'] = a.type ?? (a.assetId ? 'media' : 'text');
  const asset = a.assetId ? p.assets[a.assetId] : undefined;
  if (type === 'media' && !asset) throw new Error('media clips need a known assetId');
  const natural = asset && asset.kind !== 'image' ? asset.duration - sec(a.offset ?? 0) : sec(asset ? 5 : 4);
  const duration = Math.max(frameTicks(p.fps), snapToFrame(a.duration ? Math.min(sec(a.duration), asset && asset.kind !== 'image' ? natural : Infinity) : natural, p.fps));
  const clip = newClip({ type, start: 0, duration, name: asset?.name ?? type });
  if (type === 'media') {
    clip.assetId = asset!.id;
    clip.offset = sec(a.offset ?? 0);
  } else if (type === 'text') {
    clip.text = { ...defaultText(a.text ?? 'Your text') };
    if (a.style) {
      checkShape(clip.text, a.style, 'style');
      merge(clip.text, a.style);
    }
    if (a.color) clip.text.color = a.color;
    clip.name = clip.text.text.slice(0, 24);
  } else if (type === 'shape') {
    clip.shape = defaultShape(a.shape ?? 'rect');
    if (a.color) clip.shape.fill = a.color;
    clip.name = clip.shape.shape;
  } else if (type === 'sticker') {
    clip.sticker = { id: a.sticker ?? 'spark', color: a.color ?? '#ffd43b', size: Math.min(p.width, p.height) * 0.22 };
    clip.name = clip.sticker.id;
  } else {
    clip.solid = { color: a.color ?? '#111827', color2: a.color2 ?? '' };
  }
  Object.assign(clip.transform, a.x !== undefined && { x: a.x }, a.y !== undefined && { y: a.y }, a.scale !== undefined && { scale: a.scale });
  const kind: TrackKind = asset?.kind === 'audio' ? 'audio' : 'video';
  let start = a.start === undefined ? undefined : snapToFrame(sec(a.start), p.fps);
  if (start === undefined) {
    // Media goes to the end of the first matching track; overlays go to the start.
    const first = p.tracks.find((t) => t.kind === kind);
    const last = first?.clips[first.clips.length - 1];
    start = type === 'media' && last ? edit.clipEnd(last) : 0;
  }
  let track = trackFor(p, kind, start, duration, a.trackId);
  // Overlays belong above whatever video is already there.
  if (!a.trackId && type !== 'media' && type !== 'solid') {
    const above = p.tracks.findLastIndex((t) => t.kind === 'video' && t.clips.some((c) => c.start < start! + duration && edit.clipEnd(c) > start!));
    if (above >= 0 && p.tracks.indexOf(track) < above) {
      const higher = p.tracks.slice(above + 1).find((t) => t.kind === 'video' && !t.locked && edit.freeSlot(t, start!, duration) === start);
      if (higher) track = higher;
      else {
        track = newTrack('video', `Video ${p.tracks.filter((t) => t.kind === 'video').length + 1}`);
        p.tracks.splice(above + 1, 0, track);
      }
    }
  }
  if ((track.kind === 'audio') !== (kind === 'audio')) throw new Error(`A ${kind} clip cannot go on a ${track.kind} track`);
  edit.placeClip(p, track, clip, start);
  return clip.id;
});

command('clip.move', 'Move a clip in time or to another track (overwrites)', shape({
  clipId: str('Clip id'), start: num('Seconds', 0), trackId: str('Target track'),
}, ['clipId', 'start']), (p, a) => {
  const { track, clip } = edit.mustClip(p, a.clipId);
  const target = a.trackId ? edit.mustTrack(p, a.trackId) : track;
  if (target.locked) throw new Error('Target track is locked');
  const audio = clip.assetId && p.assets[clip.assetId]?.kind === 'audio';
  if ((target.kind === 'audio') !== Boolean(audio) && !(target.kind === 'audio' && clip.assetId && p.assets[clip.assetId]?.hasAudio) ) {
    throw new Error(`That clip cannot go on a ${target.kind} track`);
  }
  if ((target.kind === 'caption') !== (clip.type === 'caption')) throw new Error('Captions stay on caption tracks');
  if (target !== track) {
    track.clips = track.clips.filter((c) => c.id !== clip.id);
    delete clip.transition;
  }
  edit.placeClip(p, target, clip, sec(a.start));
});

command('clip.split', 'Split at a time. Without clipId, splits every clip under it', shape({ clipId: str('Clip id'), at: num('Seconds', 0) }, ['at']), (p, a) => {
  if (a.clipId) return edit.splitClip(p, a.clipId, sec(a.at));
  const t = sec(a.at);
  const made: string[] = [];
  for (const track of p.tracks) {
    if (track.locked) continue;
    const hit = track.clips.find((c) => c.start < t && edit.clipEnd(c) > t);
    if (hit) {
      const id = edit.splitClip(p, hit.id, t);
      if (id) made.push(id);
    }
  }
  return made;
});

command('clip.trim', 'Move the start or end of a clip', shape({
  clipId: str('Clip id'), edge: str('Edge', ['in', 'out']), to: num('Timeline seconds', 0), ripple: bool('Close or open the gap after it'),
}, ['clipId', 'edge', 'to']), (p, a) => edit.trimClip(p, a.clipId, a.edge, sec(a.to), a.ripple));

command('clip.roll', 'Move the cut between this clip and the one before it', shape({ clipId: str('Clip id'), to: num('Seconds', 0) }, ['clipId', 'to']), (p, a) => edit.rollEdit(p, a.clipId, sec(a.to)));
command('clip.slip', 'Change which part of the source plays', shape({ clipId: str('Clip id'), delta: num('Seconds, may be negative') }, ['clipId', 'delta']), (p, a) => edit.slipClip(p, a.clipId, sec(a.delta)));
command('clip.slide', 'Move a clip between its neighbours', shape({ clipId: str('Clip id'), delta: num('Seconds, may be negative') }, ['clipId', 'delta']), (p, a) => edit.slideClip(p, a.clipId, sec(a.delta)));

command('clip.delete', 'Delete clips; ripple closes the gaps on their tracks', shape({
  clipIds: { type: 'array', items: str('Clip id') }, ripple: bool('Close the gap'),
}, ['clipIds']), (p, a) => {
  const ids = new Set<string>(a.clipIds);
  for (const track of p.tracks) {
    if (track.locked) continue;
    const gone = track.clips.filter((c) => ids.has(c.id));
    track.clips = track.clips.filter((c) => !ids.has(c.id));
    if (!a.ripple) continue;
    for (const g of gone.sort((x, y) => y.start - x.start)) for (const c of track.clips) if (c.start >= g.start) c.start -= g.duration;
  }
});

command('clip.duplicate', 'Copy a clip to the next free spot on its track', shape({ clipId: str('Clip id') }, ['clipId']), (p, a) => {
  const { track, clip } = edit.mustClip(p, a.clipId);
  const copy: Clip = { ...JSON.parse(JSON.stringify(clip)), id: uid('clip') };
  delete copy.transition;
  copy.start = edit.freeSlot(track, edit.clipEnd(clip), copy.duration);
  track.clips.push(copy);
  edit.sortTrack(track);
  return copy.id;
});

const SETTABLE = ['name', 'transform', 'fit', 'flipH', 'flipV', 'blend', 'crop', 'color', 'chroma', 'faceBlur', 'text', 'shape', 'sticker', 'solid', 'animIn', 'animOut', 'animLoop', 'volume', 'pan', 'fadeIn', 'fadeOut', 'muted', 'denoise'];

command('clip.set', `Change clip properties. Fields: ${SETTABLE.join(', ')}. fadeIn, fadeOut and animation durations are seconds; null removes chroma or an animation`, shape({
  clipId: str('Clip id'), patch: obj('Fields to change'),
}, ['clipId', 'patch']), (p, a) => {
  const { clip } = edit.mustClip(p, a.clipId);
  const patch: P = JSON.parse(JSON.stringify(a.patch));
  for (const key of Object.keys(patch)) if (!SETTABLE.includes(key)) throw new Error(`"${key}" cannot be set`);
  for (const key of ['fadeIn', 'fadeOut']) if (typeof patch[key] === 'number') patch[key] = Math.min(clip.duration, Math.max(0, sec(patch[key])));
  for (const [key, list] of [['animIn', ANIMATIONS_IN], ['animOut', ANIMATIONS_OUT], ['animLoop', ANIMATIONS_LOOP]] as const) {
    const value = patch[key];
    if (!value) continue;
    if (!list.includes(value.id)) throw new Error(`${key}.id must be one of: ${list.join(', ')}`);
    patch[key] = { id: value.id, duration: sec(value.duration ?? (key === 'animLoop' ? 2 : 0.5)) };
  }
  if (patch.chroma && !clip.chroma) clip.chroma = { color: '#00ff00', similarity: 0.35, smoothness: 0.1, spill: 0.5 };
  if (patch.faceBlur === null) patch.faceBlur = false;
  if (patch.faceBlur && !(clip.assetId && p.assets[clip.assetId]?.faces)) throw new Error('Find the faces in this media first');
  checkShape(clip, patch, 'patch');
  merge(clip, patch);
});

command('clip.look', `Apply a built-in look: ${LOOKS.map((l) => l.id).join(', ')}, or "" to clear`, shape({ clipId: str('Clip id'), look: str('Look id', ['', ...LOOKS.map((l) => l.id)]), amount: num('Strength', 0, 1) }, ['clipId', 'look']), (p, a) => {
  const { clip } = edit.mustClip(p, a.clipId);
  clip.color.look = a.look;
  clip.color.lookAmount = a.amount ?? 1;
});

command('clip.resetColor', 'Reset all colour settings', shape({ clipId: str('Clip id') }, ['clipId']), (p, a) => {
  edit.mustClip(p, a.clipId).clip.color = defaultColor();
});

command('clip.speed', 'Set playback speed (0.1 to 16)', shape({ clipId: str('Clip id'), speed: num('Factor', 0.1, 16), ripple: bool('Shift later clips') }, ['clipId', 'speed']), (p, a) => edit.setSpeed(p, a.clipId, a.speed, a.ripple ?? true));

command('clip.detachAudio', 'Move a video clip\'s sound to its own audio clip', shape({ clipId: str('Clip id') }, ['clipId']), (p, a) => {
  const { clip } = edit.mustClip(p, a.clipId);
  const asset = clip.assetId ? p.assets[clip.assetId] : undefined;
  if (!asset?.hasAudio || asset.kind !== 'video') throw new Error('That clip has no sound to detach');
  const audio: Clip = { ...JSON.parse(JSON.stringify(clip)), id: uid('clip'), name: `${clip.name} (audio)` };
  delete audio.transition;
  const track = trackFor(p, 'audio', audio.start, audio.duration);
  edit.placeClip(p, track, audio, audio.start);
  clip.muted = true;
  return audio.id;
});

command('clip.keyframe', 'Add or replace a keyframe at a timeline time', shape({
  clipId: str('Clip id'), param: str('Property', PARAMS), at: num('Timeline seconds', 0), value: num('Value'), ease: str('Easing to the next one', ['linear', 'hold', 'ease-in', 'ease-out', 'ease']),
}, ['clipId', 'param', 'at']), (p, a) => {
  const { clip } = edit.mustClip(p, a.clipId);
  const t = Math.min(clip.duration, Math.max(0, snapToFrame(sec(a.at), p.fps) - clip.start));
  const param = a.param as Param;
  const value = a.value ?? valueAt(clip, param, t);
  const list = (clip.keyframes[param] ?? []).filter((k) => Math.abs(k.t - t) >= frameTicks(p.fps) / 2);
  list.push({ t, v: value, ease: (a.ease ?? 'ease') as Ease });
  clip.keyframes[param] = list.sort((x, y) => x.t - y.t);
});

command('clip.removeKeyframe', 'Remove a keyframe near a time, or all of a property\'s', shape({ clipId: str('Clip id'), param: str('Property', PARAMS), at: num('Timeline seconds', 0) }, ['clipId', 'param']), (p, a) => {
  const { clip } = edit.mustClip(p, a.clipId);
  const param = a.param as Param;
  const t = a.at === undefined ? null : sec(a.at) - clip.start;
  const list = t === null ? [] : (clip.keyframes[param] ?? []).filter((k) => Math.abs(k.t - t) >= frameTicks(p.fps) / 2);
  if (list.length) clip.keyframes[param] = list;
  else delete clip.keyframes[param];
});

command('clip.transition', `Set the transition into a clip from the one touching it: ${TRANSITIONS.join(', ')}, or "" to remove`, shape({
  clipId: str('Clip id'), type: str('Transition', ['', ...TRANSITIONS]), duration: num('Seconds', 0.05, 10),
}, ['clipId', 'type']), (p, a) => {
  const { track, clip, index } = edit.mustClip(p, a.clipId);
  if (!a.type) {
    delete clip.transition;
    return;
  }
  const prev = track.clips[index - 1];
  if (!prev || edit.clipEnd(prev) !== clip.start) throw new Error('A transition needs a clip touching on the left');
  clip.transition = { type: a.type, duration: Math.min(sec(a.duration ?? 0.6), clip.duration, prev.duration) };
});

command('range.delete', 'Remove time ranges and close the gaps on all sync-locked tracks', shape({ ranges }, ['ranges']), (p, a) =>
  toSec(edit.rippleDeleteRanges(p, (a.ranges as edit.Range[]).map((r) => ({ start: sec(r.start), end: sec(r.end) })))));

command('range.speed', 'Speed up time ranges on all sync-locked tracks', shape({ ranges, factor: num('Speed factor', 0.1, 16) }, ['ranges', 'factor']), (p, a) => {
  const list = edit.mergeRanges((a.ranges as edit.Range[]).map((r) => ({ start: sec(r.start), end: sec(r.end) })));
  for (const r of list.reverse()) edit.speedRange(p, r.start, r.end, a.factor);
});

command('marker.add', 'Add a timeline marker', shape({ at: num('Seconds', 0), label: str('Label'), color: str('Colour') }, ['at']), (p, a) => {
  const marker = { id: uid('mark'), t: snapToFrame(sec(a.at), p.fps), label: a.label ?? '', color: a.color ?? '#ffb020' };
  p.markers.push(marker);
  p.markers.sort((x, y) => x.t - y.t);
  return marker.id;
});

command('marker.remove', 'Remove a marker', shape({ markerId: str('Marker id') }, ['markerId']), (p, a) => {
  p.markers = p.markers.filter((m) => m.id !== a.markerId);
});

command('lut.add', 'Store a 3D LUT', shape({ name: str('Name'), size: { type: 'integer', minimum: 2, maximum: 65 }, data: str('Base64 RGB bytes') }, ['name', 'size', 'data']), (p, a) => {
  const id = uid('lut');
  p.luts[id] = { id, name: a.name, size: a.size, data: a.data };
  return id;
});

const cueList: Schema = { type: 'array', items: shape({ start: num('Seconds', 0), end: num('Seconds', 0), text: str('Caption'), words: { type: 'array', items: obj('Word') } }, ['start', 'end', 'text']) };

function writeCaptions(p: Project, cues: { start: number; end: number; text: string; words?: Word[] }[]): number {
  let track = p.tracks.find((t) => t.kind === 'caption');
  if (!track) {
    track = newTrack('caption', 'Captions');
    p.tracks.push(track);
  }
  if (track.locked) throw new Error('The caption track is locked');
  track.clips = [];
  let last = 0;
  for (const cue of [...cues].sort((a, b) => a.start - b.start)) {
    const start = Math.max(last, snapToFrame(cue.start, p.fps));
    const end = Math.max(start + frameTicks(p.fps), snapToFrame(cue.end, p.fps));
    track.clips.push(newClip({ type: 'caption', name: cue.text.slice(0, 32), start, duration: end - start, text: { ...defaultText(cue.text) }, words: cue.words }));
    last = end;
  }
  return track.clips.length;
}

command('captions.generate', 'Make caption clips from the transcripts of the media on the timeline', shape({ maxChars: num('Characters per caption', 8, 80), maxWords: num('Words per caption', 1, 20) }), (p, a) => {
  const words = timelineWords(p);
  if (!words.length) throw new Error('No transcript yet. Transcribe a clip first');
  return writeCaptions(p, cuesFromWords(words, a.maxChars, a.maxWords));
});

command('captions.set', 'Replace the captions (used for SRT and VTT import)', shape({ cues: cueList }, ['cues']), (p, a) =>
  writeCaptions(p, (a.cues as { start: number; end: number; text: string }[]).map((c) => ({ start: sec(c.start), end: sec(c.end), text: c.text }))));

command('template.apply', `Add a design template: ${TEMPLATES.map((t) => t.id).join(', ')}`, shape({ templateId: str('Template id', TEMPLATES.map((t) => t.id)), at: num('Seconds', 0) }, ['templateId']), (p, a) => {
  const template = TEMPLATES.find((t) => t.id === a.templateId)!;
  const at = snapToFrame(sec(a.at ?? 0), p.fps);
  const layers = template.build(p.width, p.height);
  const end = Math.max(...layers.map((c) => edit.clipEnd(c)));
  // One fresh track per layer so the stacking order is kept, reusing empty space above existing video.
  let floor = p.tracks.findLastIndex((t) => t.kind === 'video' && t.clips.some((c) => c.start < at + end && edit.clipEnd(c) > at));
  return layers.map((clip) => {
    const length = clip.duration;
    const start = at + clip.start;
    let index = p.tracks.findIndex((t, i) => i > floor && t.kind === 'video' && !t.locked && edit.freeSlot(t, start, length) === start);
    if (index < 0) {
      p.tracks.push(newTrack('video', `Video ${p.tracks.filter((t) => t.kind === 'video').length + 1}`));
      index = p.tracks.length - 1;
    }
    floor = index;
    edit.placeClip(p, p.tracks[index]!, clip, start);
    return clip.id;
  });
});

export interface CommandResult {
  project: Project;
  result: unknown;
  patches: Patch[];
  inverse: Patch[];
}

/** Run one command against an immutable project. Throws without changing anything. */
export function execute(project: Project, name: string, params: unknown = {}): CommandResult {
  const cmd = Object.hasOwn(commands, name) ? commands[name]! : undefined;
  if (!cmd) throw new Error(`Unknown command: ${name}`);
  validate(cmd.params, params);
  let result: unknown;
  const [next, patches, inverse] = produceWithPatches(project, (draft) => {
    const value = cmd.run(draft as Project, params as P);
    result = value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  });
  return { project: next, result, patches, inverse };
}

export const describeCommands = () => Object.values(commands).map(({ name, description, params }) => ({ name, description, params }));
