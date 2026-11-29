import { clipEnd, projectDuration, snapPoints } from '../core/edit.ts';
import { sec, toSec } from '../core/time.ts';
import { get, history, player, redo, run, saveProjectFile, set, undo, type Tool } from './app.ts';

const TOOLS: Record<string, Tool> = { v: 'select', c: 'razor', b: 'ripple', n: 'roll', y: 'slip', u: 'slide' };

function trimToPlayhead(edge: 'in' | 'out'): void {
  const { selection, time, project } = get();
  const under = project.tracks.flatMap((t) => (t.locked ? [] : t.clips)).filter((c) => c.start < time && clipEnd(c) > time);
  const clip = under.find((c) => selection.includes(c.id)) ?? under[0];
  if (!clip) return;
  run('clip.trim', { clipId: clip.id, edge, to: toSec(time), ripple: true });
  if (edge === 'in') player.seek(clip.start);
}

export function onKey(e: KeyboardEvent): void {
  const target = e.target as HTMLElement;
  const typing = target.isContentEditable || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || (target.tagName === 'INPUT' && !['range', 'checkbox', 'color', 'file'].includes((target as HTMLInputElement).type));
  if (typing || get().dialog || get().job || e.defaultPrevented) return;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const mod = e.metaKey || e.ctrlKey;
  const { selection, time } = get();
  const done = () => e.preventDefault();
  if (mod) {
    if (key === 'z') { done(); if (e.shiftKey) redo(); else undo(); }
    else if (key === 'y') { done(); redo(); }
    else if (key === 'd' && selection[0]) { done(); run('clip.duplicate', { clipId: selection[0] }); }
    else if (key === 's') { done(); saveProjectFile(); }
    else if (key === 'a') { done(); set({ selection: history.project.tracks.flatMap((t) => t.clips.map((c) => c.id)) }); }
    return;
  }
  if (e.altKey) return;
  // Let sliders keep their own arrow keys, and buttons their own Space.
  if (target.tagName === 'INPUT' && key.startsWith('Arrow')) return;
  if (key === ' ' && target.tagName === 'BUTTON' && !target.closest('.transport, .timeline')) return;
  if (key === ' ' || key === 'k') { done(); player.toggle(); }
  else if (key === 'l') player.play();
  else if (key === 'j') { player.pause(); player.seek(time - sec(1)); }
  else if (key === 'ArrowLeft') { done(); if (e.shiftKey) player.seek(time - sec(1)); else player.step(-1); }
  else if (key === 'ArrowRight') { done(); if (e.shiftKey) player.seek(time + sec(1)); else player.step(1); }
  else if (key === 'ArrowUp' || key === 'ArrowDown') {
    done();
    const points = snapPoints(history.project);
    const next = key === 'ArrowDown' ? points.find((p) => p > time + 1000) : [...points].reverse().find((p) => p < time - 1000);
    if (next !== undefined) player.seek(next);
  }
  else if (key === 'Home') player.seek(0);
  else if (key === 'End') player.seek(projectDuration(history.project));
  else if (key === 's') run('clip.split', { at: toSec(time), ...(selection[0] && { clipId: selection[0] }) });
  else if ((key === 'Delete' || key === 'Backspace') && selection.length) { done(); run('clip.delete', { clipIds: selection, ripple: e.shiftKey }); }
  else if (key === 'm') run('marker.add', { at: toSec(time) });
  else if (key === 'q') trimToPlayhead('in');
  else if (key === 'w') trimToPlayhead('out');
  else if (key === '+' || key === '=') set({ zoom: Math.min(400, get().zoom * 1.4) });
  else if (key === '-') set({ zoom: Math.max(4, get().zoom / 1.4) });
  else if (key === 'Escape') set({ selection: [], tool: 'select' });
  else if (key === '?') set({ dialog: 'help' });
  else if (TOOLS[key]) set({ tool: TOOLS[key] });
}
