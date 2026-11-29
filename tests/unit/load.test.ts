import { describe, expect, it } from 'vitest';
import { newProject } from '../../src/core/defaults.ts';
import { History } from '../../src/core/history.ts';
import { loadProjectData } from '../../src/core/load.ts';
import { resolveColor, sceneAt, curve, curveTable } from '../../src/core/scene.ts';
import { sec } from '../../src/core/time.ts';

describe('project files', () => {
  it('round-trips a project with every kind of layer', () => {
    const h = new History(newProject('Round trip'));
    h.run('template.apply', { templateId: 'sale' });
    h.run('captions.set', { cues: [{ start: 0, end: 1, text: 'hi' }] });
    const text = h.project.tracks.flatMap((t) => t.clips).find((c) => c.type === 'text')!;
    h.run('clip.keyframe', { clipId: text.id, param: 'x', at: 1, value: 5 });
    h.run('marker.add', { at: 2 });
    const back = loadProjectData(JSON.parse(JSON.stringify(h.project)));
    expect(back).toEqual(JSON.parse(JSON.stringify(h.project)));
  });

  it('refuses other files and repairs damaged ones', () => {
    expect(() => loadProjectData({ hello: 1 })).toThrow(/not a Bumva/);
    const p = loadProjectData({ version: 1, width: 1e9, tracks: [{ kind: 'video', clips: [
      { type: 'solid', start: 0, duration: sec(2), speed: -4, transform: { scale: 'x' } },
      { type: 'solid', start: sec(1), duration: sec(2) },
      { type: 'nope', duration: 5 },
    ] }, null] });
    expect(p.width).toBe(7680);
    expect(p.tracks).toHaveLength(1);
    expect(p.tracks[0]!.clips).toHaveLength(1);
    expect(p.tracks[0]!.clips[0]!.speed).toBe(0.01);
    expect(p.tracks[0]!.clips[0]!.transform.scale).toBe(1);
  });
});

describe('scene', () => {
  it('orders layers and resolves transitions, looks and curves', () => {
    const h = new History(newProject());
    h.run('clip.add', { type: 'solid', start: 0, duration: 2 });
    const b = h.run('clip.add', { type: 'solid', start: 2, duration: 2, trackId: h.project.tracks[0]!.id }) as string;
    h.run('clip.transition', { clipId: b, type: 'crossfade', duration: 1 });
    h.run('captions.set', { cues: [{ start: 0, end: 4, text: 'hi' }] });
    h.run('clip.add', { type: 'text', text: 'top', start: 0, duration: 4 });
    const scene = sceneAt(h.project, sec(2.5));
    expect(scene.map((s) => (s.kind === 'transition' ? 'transition' : s.layer.clip.type))).toEqual(['transition', 'text', 'caption']);
    expect(scene[0]).toMatchObject({ progress: 0.5 });
    expect(sceneAt(h.project, sec(9))).toEqual([]);
    h.run('clip.look', { clipId: b, look: 'mono', amount: 0.5 });
    expect(resolveColor(h.project.tracks[0]!.clips[1]!, 0).saturation).toBe(-0.5);
    const s = curve([{ x: 0, y: 0 }, { x: 0.5, y: 0.8 }, { x: 1, y: 1 }]);
    for (let x = 0.01; x <= 1; x += 0.01) expect(s(x)).toBeGreaterThanOrEqual(s(x - 0.01) - 1e-9);
    expect(curveTable(h.project.tracks[0]!.clips[0]!.color.curves)[128 * 4]).toBe(128);
  });
});
