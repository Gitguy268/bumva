/** App state and the actions behind every button. */
import { create } from 'zustand';
import { newProject } from '../core/defaults.ts';
import { findClip, projectDuration, type Range } from '../core/edit.ts';
import { History } from '../core/history.ts';
import { parseCaptions } from '../core/interchange/index.ts';
import { uid } from '../core/id.ts';
import { loadProjectData } from '../core/load.ts';
import { toSec } from '../core/time.ts';
import type { Asset, Clip, Project } from '../core/types.ts';
import { clearMedia, getMedia, openMedia, removeMedia } from '../engine/media.ts';
import { Player } from '../engine/player.ts';
import { clearRasterCache } from '../engine/raster.ts';
import { dropFile, keepFile, loadProject, saveProject, storedFile } from '../engine/storage.ts';

export type Workspace = 'design' | 'edit' | 'cut' | 'color' | 'audio' | 'captions';
export type Tool = 'select' | 'razor' | 'ripple' | 'roll' | 'slip' | 'slide';
export type Dialog = 'export' | 'agent' | 'help' | null;

export interface Job {
  label: string;
  fraction: number;
  cancel?: () => void;
}

export interface Toast {
  id: string;
  text: string;
  kind: 'info' | 'error';
}

export const history = new History(newProject('My video'));

export const useUI = create(() => ({
  project: history.project as Project,
  selection: [] as string[],
  time: 0,
  playing: false,
  workspace: 'design' as Workspace,
  tool: 'select' as Tool,
  /** Timeline pixels per second. */
  zoom: 60,
  snapping: true,
  canUndo: false,
  canRedo: false,
  dialog: null as Dialog,
  job: null as Job | null,
  toasts: [] as Toast[],
  /** Ranges the Cut workspace proposes, in ticks. */
  preview: [] as Range[],
  missing: [] as string[],
  theme: 'dark' as 'dark' | 'light',
  /** Bumps when a new picture has been drawn (scopes and overlays follow it). */
  frame: 0,
  saved: true,
}));

export const set = useUI.setState;
export const get = useUI.getState;

export function toast(text: string, kind: Toast['kind'] = 'info'): void {
  const item = { id: uid('toast'), text, kind };
  set({ toasts: [...get().toasts.slice(-3), item] });
  setTimeout(() => set({ toasts: get().toasts.filter((t) => t.id !== item.id) }), kind === 'error' ? 7000 : 3500);
}

export const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export const player = new Player(
  () => history.project,
  (time, playing) => set({ time, playing }),
  () => set({ frame: get().frame + 1 }),
  (text) => toast(text, 'error'),
);

let saveTimer = 0;

function publish(): void {
  const project = history.project;
  const changed = project !== get().project;
  const selection = get().selection.filter((id) => findClip(project, id));
  set({ project, selection, canUndo: history.canUndo, canRedo: history.canRedo, ...(changed && { saved: false, preview: [] }) });
  if (!changed) return;
  void player.refresh();
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    saveProject(history.project).then(() => set({ saved: true }), () => toast('Autosave failed. Use Save to keep a copy.', 'error'));
  }, 500);
}

/** Run a command; throws for callers that want the error. */
export function exec(name: string, params?: unknown): unknown {
  const result = history.run(name, params);
  publish();
  return result;
}

/** Run a command from the UI, showing errors instead of throwing. */
export function run(name: string, params?: unknown): unknown {
  try {
    return exec(name, params);
  } catch (error) {
    toast(message(error), 'error');
    return undefined;
  }
}

/** Preview a change while dragging; every call starts again from where the drag began. */
export function live(label: string, change: () => void): void {
  history.begin(label);
  try {
    change();
  } catch (error) {
    toast(message(error), 'error');
  }
  publish();
}

export function commit(): void {
  history.end();
  publish();
}

export function undo(): void {
  if (history.undo()) publish();
}

export function redo(): void {
  if (history.redo()) publish();
}

export const selectedClip = (p: Project, selection: string[]): Clip | undefined => (selection[0] ? findClip(p, selection[0])?.clip : undefined);

export function useSelected(): Clip | undefined {
  return useUI((s) => selectedClip(s.project, s.selection));
}

/** Wrap a long task in the progress overlay. */
export async function withJob<T>(label: string, task: (report: (fraction: number, label?: string) => void, signal: AbortSignal) => Promise<T>): Promise<T | undefined> {
  if (get().job) {
    toast('Wait for the current task to finish', 'error');
    return undefined;
  }
  const controller = new AbortController();
  const cancel = () => controller.abort();
  player.pause();
  set({ job: { label, fraction: 0, cancel } });
  try {
    return await task((fraction, next) => set({ job: { label: next ?? label, fraction, cancel } }), controller.signal);
  } catch (error) {
    if ((error as Error)?.name !== 'AbortError') toast(message(error), 'error');
    return undefined;
  } finally {
    set({ job: null });
  }
}

/** Import one file and register it. */
export async function importFile(file: Blob, name: string): Promise<Asset> {
  const asset = await openMedia(file, name);
  exec('asset.add', { asset });
  if (!(await keepFile(asset.id, file))) toast('This browser would not keep a copy of the file, so you will need to relink it after a reload.');
  return asset;
}

export async function importFiles(files: Iterable<File>, place = false): Promise<Asset[]> {
  const out: Asset[] = [];
  // Copy first: a file input's list is emptied when its value is reset.
  for (const file of [...files]) {
    try {
      if (/\.(bumva|json)$/i.test(file.name)) {
        await openProjectFile(file);
        continue;
      }
      if (/\.(srt|vtt)$/i.test(file.name)) {
        const cues = parseCaptions(await file.text()).map((c) => ({ start: toSec(c.start), end: toSec(c.end), text: c.text }));
        if (!cues.length) throw new Error(`${file.name} has no captions`);
        run('captions.set', { cues });
        continue;
      }
      const asset = await importFile(file, file.name);
      out.push(asset);
      if (place) run('clip.add', { assetId: asset.id });
    } catch (error) {
      toast(message(error), 'error');
    }
  }
  return out;
}

/** Add media at the end, adopting its size and frame rate if the timeline is empty. */
export function addAsset(asset: Asset, start?: number, trackId?: string): string | undefined {
  const empty = !get().project.tracks.some((t) => t.clips.length);
  if (empty && asset.kind === 'video' && asset.width && asset.height) {
    const near = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60].find((r) => Math.abs(r - asset.fps) < 0.02) ?? Math.max(1, Math.min(60, Math.round(asset.fps || 30)));
    const fps = near % 1 ? { num: Math.round(near * 1001 / 1000) * 1000, den: 1001 } : { num: near, den: 1 };
    run('project.set', { width: asset.width, height: asset.height, fps });
  }
  return run('clip.add', { assetId: asset.id, start, trackId }) as string | undefined;
}

export function removeAsset(id: string): void {
  run('asset.remove', { assetId: id });
  removeMedia(id);
  // The stored copy stays until the next new project, so undo can bring it back.
}

export async function attachStored(project: Project): Promise<void> {
  const missing: string[] = [];
  for (const asset of Object.values(project.assets)) {
    if (getMedia(asset.id)) continue;
    const file = await storedFile(asset.id);
    try {
      if (!file) throw new Error('not stored');
      await openMedia(asset.mime ? new Blob([file], { type: asset.mime }) : file, asset.name, asset.id);
    } catch {
      missing.push(asset.id);
    }
  }
  set({ missing });
  void player.refresh();
}

export async function relink(assetId: string, file: File): Promise<void> {
  try {
    const found = await openMedia(file, file.name, assetId);
    // Face positions belong to the old file; without them the whole picture is hidden until they are found again.
    if (found.size !== get().project.assets[assetId]?.size) exec('asset.setFaces', { assetId });
    await keepFile(assetId, file);
    set({ missing: get().missing.filter((id) => id !== assetId) });
    toast(`Relinked ${file.name}`);
    void player.refresh();
  } catch (error) {
    toast(message(error), 'error');
  }
}

export function replaceProject(project: Project): void {
  player.pause();
  history.reset(project);
  clearRasterCache();
  set({ selection: [], preview: [], missing: [] });
  publish();
  player.seek(0);
}

export async function startOver(): Promise<void> {
  for (const id of Object.keys(history.project.assets)) await dropFile(id);
  clearMedia();
  replaceProject(newProject('My video'));
}

export async function openProjectFile(file: Blob): Promise<void> {
  const project = loadProjectData(JSON.parse(await file.text()));
  const busy = history.project.tracks.some((t) => t.clips.length);
  if (busy && !confirm(`Open “${project.name}”? It replaces the project you have open. Save that first if you want to keep it.`)) return;
  replaceProject(project);
  await attachStored(project);
  if (get().missing.length) toast('Some media is not on this computer yet. Relink it in the Media panel.');
}

export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function saveProjectFile(): void {
  const p = get().project;
  download(new Blob([JSON.stringify(p)], { type: 'application/json' }), `${p.name || 'project'}.bumva`);
}

export function setTheme(theme: 'dark' | 'light'): void {
  set({ theme });
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem('bumva-theme', theme);
  } catch {
    // Private windows can refuse storage.
  }
}

export function fitZoom(width: number): void {
  const seconds = toSec(projectDuration(get().project));
  if (seconds > 0) set({ zoom: Math.max(4, Math.min(400, (width - 60) / seconds)) });
}

export async function boot(): Promise<void> {
  try {
    const theme = localStorage.getItem('bumva-theme');
    if (theme === 'light' || theme === 'dark') setTheme(theme);
  } catch {
    // Fine without it.
  }
  try {
    const saved = await loadProject();
    if (!saved) return;
    const project = loadProjectData(saved);
    history.reset(project);
    set({ project });
    await attachStored(project);
  } catch (error) {
    toast(`Could not restore the last session: ${message(error)}`, 'error');
  }
}
