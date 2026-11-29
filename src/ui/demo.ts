/** A short project made only from titles, shapes and synthesised sound. */
import { TICKS } from '../core/time.ts';
import { addSound } from './actions.ts';
import { player, run, set, useUI } from './app.ts';

export async function loadDemo(): Promise<void> {
  run('project.set', { name: 'Bumva demo' });
  run('template.apply', { templateId: 'gradient-title', at: 0 });
  run('template.apply', { templateId: 'sale', at: 4 });
  run('template.apply', { templateId: 'neon-night', at: 8 });
  const { project } = useUI.getState();
  const backgrounds = project.tracks.find((t) => t.kind === 'video')!.clips;
  backgrounds.slice(1).forEach((clip, i) => run('clip.transition', { clipId: clip.id, type: i ? 'circle' : 'push-up' }));
  for (const [name, t] of [['whoosh', 3.7], ['pop', 4.1], ['riser', 6.1], ['boom', 8]] as const) {
    player.seek(t * TICKS);
    await addSound(name);
  }
  run('marker.add', { at: 4, label: 'Part two' });
  set({ selection: [], toasts: [] });
  // Start on a frame where the title has finished animating in.
  player.seek(TICKS * 1.5);
}
