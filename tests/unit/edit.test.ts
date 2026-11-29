import { describe, expect, it } from 'vitest';
import { commands, execute } from '../../src/core/commands/index.ts';
import { TEMPLATES, TRANSITIONS } from '../../src/core/design.ts';
import { clipEnd, findClip } from '../../src/core/edit.ts';
import { History } from '../../src/core/history.ts';
import { newProject } from '../../src/core/defaults.ts';
import { RATES, TICKS, frameTicks, sec, snapToFrame, timecode, toSec } from '../../src/core/time.ts';
import { timelineWords, rangesForWords } from '../../src/core/transcript.ts';
import type { Asset, Project } from '../../src/core/types.ts';

const video: Asset = { id: 'a1', kind: 'video', name: 'v.mp4', duration: sec(20), width: 1280, height: 720, fps: 30, hasVideo: true, hasAudio: true, size: 1, mime: 'video/mp4' };

function setup() {
  const h = new History(newProject());
  h.run('asset.add', { asset: video });
  return h;
}

const clips = (p: Project, track = 0) => p.tracks[track]!.clips.map((c) => [toSec(c.start), toSec(clipEnd(c)), toSec(c.offset)]);

function checkInvariants(p: Project) {
  for (const t of p.tracks) {
    for (let i = 0; i < t.clips.length; i++) {
      expect(t.clips[i]!.duration).toBeGreaterThan(0);
      expect(t.clips[i]!.start).toBeGreaterThanOrEqual(i ? clipEnd(t.clips[i - 1]!) : 0);
    }
  }
}

describe('time', () => {
  it('has a whole number of ticks per frame at every rate', () => {
    for (const rate of Object.values(RATES)) expect(Number.isInteger(frameTicks(rate))).toBe(true);
    for (const hz of [44100, 48000, 96000]) expect(Number.isInteger(TICKS / hz)).toBe(true);
  });
  it('survives the seconds round trip and does not drift', () => {
    const rate = RATES['29.97']!;
    const t = snapToFrame(sec(3600), rate);
    expect(sec(toSec(t))).toBe(t);
    expect(t % frameTicks(rate)).toBe(0);
    expect(timecode(sec(61), RATES['30']!)).toBe('00:01:01:00');
  });
});

describe('editing commands', () => {
  it('appends media, splits, and undoes in one step each', () => {
    const h = setup();
    const id = h.run('clip.add', { assetId: 'a1' }) as string;
    h.run('clip.add', { assetId: 'a1', duration: 2 });
    expect(clips(h.project)).toEqual([[0, 20, 0], [20, 22, 0]]);
    h.run('clip.split', { clipId: id, at: 5 });
    expect(clips(h.project)).toEqual([[0, 5, 0], [5, 20, 5], [20, 22, 0]]);
    h.undo();
    expect(clips(h.project)).toEqual([[0, 20, 0], [20, 22, 0]]);
    h.redo();
    expect(clips(h.project)).toHaveLength(3);
  });

  it('overwrites when a clip is moved onto another', () => {
    const h = setup();
    h.run('clip.add', { assetId: 'a1', duration: 10 });
    const b = h.run('clip.add', { assetId: 'a1', duration: 2 }) as string;
    h.run('clip.move', { clipId: b, start: 4 });
    expect(clips(h.project)).toEqual([[0, 4, 0], [4, 6, 0], [6, 10, 6]]);
    checkInvariants(h.project);
  });

  it('trims within the source and neighbours, with and without ripple', () => {
    const h = setup();
    const a = h.run('clip.add', { assetId: 'a1', duration: 5, offset: 2 }) as string;
    const b = h.run('clip.add', { assetId: 'a1', duration: 5 }) as string;
    h.run('clip.trim', { clipId: a, edge: 'out', to: 9 });
    expect(clips(h.project)[0]).toEqual([0, 5, 2]);
    h.run('clip.trim', { clipId: a, edge: 'in', to: 1 });
    expect(clips(h.project)[0]).toEqual([1, 5, 3]);
    h.run('clip.trim', { clipId: a, edge: 'out', to: 3, ripple: true });
    expect(clips(h.project)).toEqual([[1, 3, 3], [3, 8, 0]]);
    h.run('clip.trim', { clipId: b, edge: 'in', to: 4, ripple: true });
    expect(clips(h.project)).toEqual([[1, 3, 3], [3, 7, 1]]);
  });

  it('rolls, slips and slides', () => {
    const h = setup();
    const a = h.run('clip.add', { assetId: 'a1', duration: 4 }) as string;
    const b = h.run('clip.add', { assetId: 'a1', duration: 4, offset: 6 }) as string;
    h.run('clip.add', { assetId: 'a1', duration: 4, offset: 10 });
    h.run('clip.roll', { clipId: b, to: 5 });
    expect(clips(h.project)).toEqual([[0, 5, 0], [5, 8, 7], [8, 12, 10]]);
    h.run('clip.slip', { clipId: b, delta: -2 });
    expect(clips(h.project)[1]).toEqual([5, 8, 5]);
    h.run('clip.slide', { clipId: b, delta: -1 });
    expect(clips(h.project)).toEqual([[0, 4, 0], [4, 7, 5], [7, 12, 9]]);
    expect(findClip(h.project, a)).toBeTruthy();
  });

  it('ripple deletes ranges across sync-locked tracks only', () => {
    const h = setup();
    h.run('clip.add', { assetId: 'a1', duration: 10 });
    h.run('clip.add', { type: 'solid', trackId: h.project.tracks[1]!.id, start: 8, duration: 2 });
    h.run('marker.add', { at: 9 });
    h.run('range.delete', { ranges: [{ start: 2, end: 4 }, { start: 6, end: 7 }] });
    expect(clips(h.project)).toEqual([[0, 2, 0], [2, 4, 4], [4, 7, 7]]);
    expect(clips(h.project, 1)).toEqual([[5, 7, 0]]);
    expect(toSec(h.project.markers[0]!.t)).toBe(6);
    checkInvariants(h.project);
  });

  it('speeds a range and shifts what follows', () => {
    const h = setup();
    h.run('clip.add', { assetId: 'a1', duration: 10 });
    h.run('range.speed', { ranges: [{ start: 2, end: 6 }], factor: 4 });
    expect(clips(h.project)).toEqual([[0, 2, 0], [2, 3, 2], [3, 7, 6]]);
    expect(h.project.tracks[0]!.clips[1]!.speed).toBe(4);
    checkInvariants(h.project);
  });

  it('changes clip speed and keeps the same source', () => {
    const h = setup();
    const a = h.run('clip.add', { assetId: 'a1', duration: 8 }) as string;
    h.run('clip.add', { assetId: 'a1', duration: 2 });
    h.run('clip.speed', { clipId: a, speed: 2 });
    expect(clips(h.project)).toEqual([[0, 4, 0], [4, 6, 0]]);
  });

  it('keeps keyframes continuous across a split', () => {
    const h = setup();
    const a = h.run('clip.add', { assetId: 'a1', duration: 4 }) as string;
    h.run('clip.keyframe', { clipId: a, param: 'scale', at: 0, value: 1, ease: 'linear' });
    h.run('clip.keyframe', { clipId: a, param: 'scale', at: 4, value: 3 });
    h.run('clip.split', { clipId: a, at: 2 });
    const [l, r] = h.project.tracks[0]!.clips;
    expect(l!.keyframes.scale!.at(-1)!.v).toBe(2);
    expect(r!.keyframes.scale![0]).toMatchObject({ t: 0, v: 2 });
  });

  it('puts overlays above video and keeps template layer order', () => {
    const h = setup();
    h.run('clip.add', { assetId: 'a1', duration: 6 });
    h.run('clip.add', { type: 'text', text: 'Hi', start: 0 });
    expect(h.project.tracks[1]!.clips[0]!.type).toBe('text');
    for (const t of TEMPLATES) {
      const p = newProject();
      const r = execute(p, 'template.apply', { templateId: t.id });
      const order = (r.result as string[]).map((id) => r.project.tracks.findIndex((tr) => tr.clips.some((c) => c.id === id)));
      expect(order).toEqual([...order].sort((x, y) => x - y));
      expect(new Set(order).size).toBe(order.length);
    }
  });

  it('only allows a transition between touching clips', () => {
    const h = setup();
    const a = h.run('clip.add', { assetId: 'a1', duration: 2 }) as string;
    const b = h.run('clip.add', { assetId: 'a1', duration: 2 }) as string;
    expect(() => h.run('clip.transition', { clipId: a, type: 'crossfade' })).toThrow(/touching/);
    for (const type of TRANSITIONS) h.run('clip.transition', { clipId: b, type });
    expect(h.project.tracks[0]!.clips[1]!.transition!.type).toBe('blur');
  });

  it('rejects bad input without changing the project', () => {
    const h = setup();
    const a = h.run('clip.add', { assetId: 'a1' }) as string;
    const before = h.project;
    expect(() => h.run('clip.set', { clipId: a, patch: { id: 'x' } })).toThrow();
    expect(() => h.run('clip.set', { clipId: a, patch: { transform: { scale: 'big' } } })).toThrow();
    expect(() => h.run('clip.speed', { clipId: a, speed: 0 })).toThrow();
    expect(() => h.run('clip.add', { assetId: 'nope' })).toThrow();
    expect(() => h.run('toString', {})).toThrow(/Unknown/);
    expect(h.project).toBe(before);
    expect(Object.keys(commands).length).toBeGreaterThan(30);
  });

  it('resizes and keeps layers inside the frame', () => {
    const h = setup();
    h.run('clip.add', { type: 'text', text: 'Hi', x: 960, y: 0 });
    h.run('project.resize', { preset: '9:16' });
    expect(h.project.width).toBe(1080);
    expect(h.project.tracks[0]!.clips[0]!.transform.x).toBe(540);
  });

  it('cuts video by deleting words and makes captions', () => {
    const h = setup();
    h.run('clip.add', { assetId: 'a1', duration: 6 });
    h.run('asset.setTranscript', { assetId: 'a1', words: [
      { text: 'so', start: 0.5, end: 0.8 }, { text: 'um', start: 1, end: 1.4 }, { text: 'hello.', start: 1.5, end: 2 },
    ] });
    const words = timelineWords(h.project);
    const ranges = rangesForWords(words, [1]).map((r) => ({ start: toSec(r.start), end: toSec(r.end) }));
    expect(ranges).toEqual([{ start: 1, end: 1.5 }]);
    h.run('range.delete', { ranges });
    expect(timelineWords(h.project).map((w) => w.text)).toEqual(['so', 'hello.']);
    expect(h.run('captions.generate')).toBe(1);
    expect(h.project.tracks.find((t) => t.kind === 'caption')!.clips[0]!.text!.text).toBe('so hello.');
  });

  it('keeps caption words lined up when the video is cut or sped up', () => {
    const h = setup();
    h.run('clip.add', { assetId: 'a1', duration: 8 });
    h.run('asset.setTranscript', { assetId: 'a1', words: ['one', 'two', 'three', 'four'].map((text, i) => ({ text, start: i + 1, end: i + 1.8 })) });
    h.run('captions.generate');
    h.run('range.delete', { ranges: [{ start: 2, end: 3 }] });
    const captions = () => h.project.tracks.find((t) => t.kind === 'caption')!.clips;
    expect(captions().map((c) => c.text!.text)).toEqual(['one', 'three four']);
    for (const c of captions()) expect(c.words!.map((w) => w.text).join(' ')).toBe(c.text!.text);
    expect(toSec(captions()[1]!.words![1]!.start)).toBeCloseTo(1, 5);
    h.run('range.speed', { ranges: [{ start: 0, end: 7 }], factor: 2 });
    expect(toSec(captions()[1]!.words![1]!.start)).toBeCloseTo(0.5, 5);
    checkInvariants(h.project);
  });

  it('survives random edits with the track invariant intact', () => {
    const h = setup();
    let seed = 7;
    const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let i = 0; i < 400; i++) {
      const all = h.project.tracks.flatMap((t) => t.clips);
      const c = all[Math.floor(rand() * all.length)];
      const at = rand() * 30;
      const ops: [string, object][] = c
        ? [
            ['clip.split', { at }], ['clip.trim', { clipId: c.id, edge: rand() > 0.5 ? 'in' : 'out', to: at, ripple: rand() > 0.5 }],
            ['clip.move', { clipId: c.id, start: at }], ['clip.delete', { clipIds: [c.id], ripple: rand() > 0.5 }],
            ['range.delete', { ranges: [{ start: at, end: at + rand() }] }], ['clip.speed', { clipId: c.id, speed: 0.5 + rand() * 3 }],
            ['range.speed', { ranges: [{ start: at, end: at + 1 }], factor: 2 }], ['clip.add', { assetId: 'a1', duration: 1 + rand() * 4, start: at }],
            ['clip.slip', { clipId: c.id, delta: rand() - 0.5 }], ['clip.duplicate', { clipId: c.id }],
          ]
        : [['clip.add', { assetId: 'a1', duration: 3 }]];
      const [name, params] = ops[Math.floor(rand() * ops.length)]!;
      h.run(name, params);
      checkInvariants(h.project);
      for (const t of h.project.tracks) for (const k of t.clips) if (k.assetId) expect(k.offset).toBeGreaterThanOrEqual(0);
    }
    while (h.undo()) checkInvariants(h.project);
    expect(sec(0)).toBe(0);
  });
});
