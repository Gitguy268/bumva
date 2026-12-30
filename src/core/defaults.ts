import { uid } from './id.ts';
import type { AudioEffect, Clip, ColorSettings, Project, TextSpec, TextStyle, Track, TrackKind } from './types.ts';

const flat = () => [{ x: 0, y: 0 }, { x: 1, y: 1 }];

export const defaultColor = (): ColorSettings => ({
  exposure: 0, contrast: 0, saturation: 0, temperature: 0, tint: 0, highlights: 0, shadows: 0,
  vignette: 0, blur: 0, sharpen: 0,
  lift: { x: 0, y: 0, l: 0 }, gamma: { x: 0, y: 0, l: 0 }, gain: { x: 0, y: 0, l: 0 },
  curves: { master: flat(), r: flat(), g: flat(), b: flat() },
  look: '', lookAmount: 1, lut: '',
});

export const defaultTextStyle = (): TextStyle => ({
  font: 'Inter', size: 96, weight: 700, italic: false, color: '#ffffff', align: 'center', letterSpacing: 0,
  lineHeight: 1.15, stroke: '#000000', strokeWidth: 0, shadow: '#00000088', shadowBlur: 0, shadowY: 0,
  background: '', backgroundPad: 24, backgroundRadius: 16, uppercase: false, color2: '',
});

export const defaultText = (text = 'Your text'): TextSpec => ({ ...defaultTextStyle(), text, maxWidth: 0.86 });

export function newClip(partial: Partial<Clip> & Pick<Clip, 'type' | 'start' | 'duration'>): Clip {
  return {
    id: uid('clip'), name: partial.type, offset: 0, speed: 1,
    transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
    fit: 'contain', flipH: false, flipV: false, blend: 'normal',
    crop: { left: 0, top: 0, right: 0, bottom: 0 },
    keyframes: {}, color: defaultColor(), faceBlur: false,
    volume: 0, pan: 0, fadeIn: 0, fadeOut: 0, muted: false, denoise: 0,
    ...partial,
  };
}

export function newTrack(kind: TrackKind, name: string): Track {
  return {
    id: uid('track'), kind, name, muted: false, hidden: false, locked: false, solo: false,
    syncLock: true, gain: 0, pan: 0, effects: [], clips: [],
  };
}

export function defaultEffect(type: AudioEffect['type']): AudioEffect {
  const params: Record<AudioEffect['type'], Record<string, number>> = {
    eq: { low: 0, mid: 0, high: 0, midFreq: 1200, highpass: 0 },
    compressor: { threshold: -18, ratio: 3, attack: 10, release: 150, makeup: 0 },
    limiter: { ceiling: -1, release: 80 },
    reverb: { size: 0.5, mix: 0.2 },
    delay: { time: 0.3, feedback: 0.35, mix: 0.25 },
    gate: { threshold: -45, release: 120 },
    declick: {},
  };
  return { type, enabled: true, params: { ...params[type] } };
}

export function newProject(name = 'Untitled'): Project {
  return {
    version: 1, id: uid('proj'), name, width: 1920, height: 1080, fps: { num: 30, den: 1 }, sampleRate: 48000,
    background: '#000000', assets: {}, luts: {}, markers: [], masterGain: 0,
    tracks: [newTrack('video', 'Video 1'), newTrack('video', 'Video 2'), newTrack('audio', 'Audio 1'), newTrack('caption', 'Captions')],
    captionStyle: {
      ...defaultTextStyle(), size: 64, weight: 800, strokeWidth: 8, position: 0.82, highlight: '#ffd43b', mode: 'line',
    },
  };
}
