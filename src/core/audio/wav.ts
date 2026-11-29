import type { Stereo } from './dsp.ts';

/** 16-bit stereo WAV header for `frames` samples. */
export function wavHeader(frames: number, rate: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(44);
  const view = new DataView(bytes.buffer);
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + frames * 4, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, frames * 4, true);
  return bytes;
}

export function pcm16([l, r]: Stereo): Uint8Array<ArrayBuffer> {
  const out = new Int16Array(l.length * 2);
  for (let i = 0; i < l.length; i++) {
    out[i * 2] = Math.round(Math.max(-1, Math.min(1, l[i]!)) * 32767);
    out[i * 2 + 1] = Math.round(Math.max(-1, Math.min(1, r[i]!)) * 32767);
  }
  return new Uint8Array(out.buffer);
}
