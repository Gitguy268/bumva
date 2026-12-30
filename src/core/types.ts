import type { FaceSample } from './faces.ts';
import type { Rate } from './time.ts';

export type AssetKind = 'video' | 'audio' | 'image';

export interface Word {
  text: string;
  /** Source time in ticks. */
  start: number;
  end: number;
}

export interface Asset {
  id: string;
  kind: AssetKind;
  name: string;
  /** Ticks. Images have 0. */
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasVideo: boolean;
  hasAudio: boolean;
  size: number;
  mime: string;
  videoCodec?: string;
  audioCodec?: string;
  transcript?: Word[];
  /** Set once the faces have been searched for, also when there are none. */
  faces?: FaceSample[];
}

export type Ease = 'linear' | 'hold' | 'ease-in' | 'ease-out' | 'ease';

export interface Keyframe {
  /** Ticks from the clip start. */
  t: number;
  v: number;
  ease: Ease;
}

export type Param =
  | 'x' | 'y' | 'scale' | 'rotation' | 'opacity' | 'volume'
  | 'exposure' | 'contrast' | 'saturation' | 'temperature' | 'tint' | 'blur';

export interface Wheel {
  /** Colour balance puck, each -1..1. */
  x: number;
  y: number;
  /** Luminance offset, -1..1. */
  l: number;
}

export interface CurvePoint {
  x: number;
  y: number;
}

export interface ColorSettings {
  exposure: number;
  contrast: number;
  saturation: number;
  temperature: number;
  tint: number;
  highlights: number;
  shadows: number;
  vignette: number;
  blur: number;
  sharpen: number;
  lift: Wheel;
  gamma: Wheel;
  gain: Wheel;
  curves: { master: CurvePoint[]; r: CurvePoint[]; g: CurvePoint[]; b: CurvePoint[] };
  look: string;
  lookAmount: number;
  lut: string;
}

export interface ChromaKey {
  color: string;
  similarity: number;
  smoothness: number;
  spill: number;
}

export interface TextStyle {
  font: string;
  size: number;
  weight: number;
  italic: boolean;
  color: string;
  align: 'left' | 'center' | 'right';
  letterSpacing: number;
  lineHeight: number;
  stroke: string;
  strokeWidth: number;
  shadow: string;
  shadowBlur: number;
  shadowY: number;
  background: string;
  backgroundPad: number;
  backgroundRadius: number;
  uppercase: boolean;
  /** Second colour turns the fill into a vertical gradient. */
  color2: string;
}

export interface TextSpec extends TextStyle {
  text: string;
  /** Wrap width as a fraction of the frame width. */
  maxWidth: number;
}

export interface ShapeSpec {
  shape: 'rect' | 'ellipse' | 'triangle' | 'star' | 'line' | 'arrow' | 'heart' | 'bubble';
  width: number;
  height: number;
  fill: string;
  fill2: string;
  stroke: string;
  strokeWidth: number;
  radius: number;
}

export interface Anim {
  id: string;
  /** Ticks. */
  duration: number;
}

export interface Transform {
  /** Pixel offset of the centre from the frame centre, in project pixels. */
  x: number;
  y: number;
  scale: number;
  /** Degrees. */
  rotation: number;
  opacity: number;
}

export type ClipType = 'media' | 'text' | 'shape' | 'sticker' | 'solid' | 'caption';

export type BlendMode = 'normal' | 'multiply' | 'screen' | 'overlay' | 'add' | 'darken' | 'lighten' | 'difference' | 'softlight';

export interface Clip {
  id: string;
  type: ClipType;
  name: string;
  assetId?: string;
  start: number;
  duration: number;
  /** Source in point in ticks. */
  offset: number;
  speed: number;
  transform: Transform;
  fit: 'contain' | 'cover' | 'fill';
  flipH: boolean;
  flipV: boolean;
  blend: BlendMode;
  crop: { left: number; top: number; right: number; bottom: number };
  keyframes: Partial<Record<Param, Keyframe[]>>;
  color: ColorSettings;
  chroma?: ChromaKey;
  /** Pixelate the faces in `Asset.faces`. */
  faceBlur: boolean;
  text?: TextSpec;
  shape?: ShapeSpec;
  sticker?: { id: string; color: string; size: number };
  /** Word timings of a caption clip, relative to its start. */
  words?: Word[];
  solid?: { color: string; color2: string };
  animIn?: Anim;
  animOut?: Anim;
  animLoop?: Anim;
  /** Transition from the clip that ends where this one starts. */
  transition?: { type: string; duration: number };
  volume: number;
  pan: number;
  fadeIn: number;
  fadeOut: number;
  muted: boolean;
  /** Noise reduction amount 0..1. */
  denoise: number;
}

export type TrackKind = 'video' | 'audio' | 'caption';

export interface AudioEffect {
  type: 'eq' | 'compressor' | 'limiter' | 'reverb' | 'delay' | 'gate' | 'declick';
  enabled: boolean;
  params: Record<string, number>;
}

export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  muted: boolean;
  hidden: boolean;
  locked: boolean;
  solo: boolean;
  /** Whether ripple deletes across all tracks shift this one. */
  syncLock: boolean;
  gain: number;
  pan: number;
  effects: AudioEffect[];
  clips: Clip[];
}

export interface Marker {
  id: string;
  t: number;
  label: string;
  color: string;
}

export interface Lut {
  id: string;
  name: string;
  size: number;
  /** RGB bytes, base64, red varies fastest. */
  data: string;
}

export interface Project {
  version: 1;
  id: string;
  name: string;
  width: number;
  height: number;
  fps: Rate;
  sampleRate: number;
  background: string;
  assets: Record<string, Asset>;
  /** Index 0 is the bottom layer. */
  tracks: Track[];
  markers: Marker[];
  luts: Record<string, Lut>;
  masterGain: number;
  captionStyle: TextStyle & { position: number; highlight: string; mode: 'line' | 'word' };
}
