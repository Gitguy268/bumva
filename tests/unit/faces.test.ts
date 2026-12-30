import { describe, expect, it } from 'vitest';
import { newProject } from '../../src/core/defaults.ts';
import { facesAt, MAX_FACES, type FaceBox } from '../../src/core/faces.ts';
import { History } from '../../src/core/history.ts';
import { loadProjectData } from '../../src/core/load.ts';
import { sec } from '../../src/core/time.ts';

const box = (x: number): FaceBox => [x, 0.2, 0.1, 0.2];
const samples = (...boxes: FaceBox[][]) => boxes.map((b, i) => ({ t: sec(i / 10), boxes: b }));

describe('faces', () => {
  it('follows a face between samples', () => {
    const [a] = facesAt(samples([box(0.2)], [box(0.24)]), sec(0.05));
    expect(a![0]).toBeCloseTo(0.22);
  });

  it('keeps a lost face hidden for half a second, and hides a new one early', () => {
    const s = samples([box(0.2)], ...Array.from({ length: 9 }, () => []), [box(0.7)]);
    expect(facesAt(s, sec(0.45))).toEqual([box(0.2)]);
    expect(facesAt(s, sec(0.55))).toEqual([box(0.7)]);
    expect(facesAt(samples([box(0.2)], ...Array.from({ length: 9 }, () => [])), sec(0.8))).toEqual([]);
  });

  it('hides the whole picture when positions are missing or too many', () => {
    const everything = [[-1, -1, 3, 3]];
    expect(facesAt(undefined, 0)).toEqual(everything);
    expect(facesAt(samples(Array.from({ length: MAX_FACES + 1 }, (_, i) => [i, 0, 0.1, 0.1])), 0)).toEqual(everything);
    expect(facesAt(samples([]), 0)).toEqual([]);
  });

  it('needs the faces before it can blur, and survives a damaged project file', () => {
    const h = new History(newProject());
    h.run('asset.add', { asset: { id: 'a', kind: 'video', name: 'a.webm', duration: sec(2), width: 640, height: 360, fps: 30, hasVideo: true, hasAudio: false, size: 1, mime: '' } });
    const clipId = h.run('clip.add', { assetId: 'a', start: 0 }) as string;
    expect(() => h.run('clip.set', { clipId, patch: { faceBlur: true } })).toThrow(/Find the faces/);
    h.run('asset.setFaces', { assetId: 'a', frames: [{ t: 0, boxes: [box(0.2)] }] });
    h.run('clip.set', { clipId, patch: { faceBlur: true } });
    const raw = JSON.parse(JSON.stringify(h.project));
    expect(loadProjectData(raw)).toEqual(raw);
    raw.assets.a.faces = [{ t: 0, boxes: [[0, 'x', 1, 1], [1, 2], box(0.3)] }, 5];
    const back = loadProjectData(raw);
    expect(back.assets.a!.faces).toEqual([{ t: 0, boxes: [box(0.3)] }]);
    expect(back.tracks[0]!.clips[0]!.faceBlur).toBe(true);
  });
});
