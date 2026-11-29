/** Undo and redo from Immer patches. A gesture groups many edits into one step. */
import { applyPatches, type Patch } from 'immer';
import { execute } from './commands/index.ts';
import type { Project } from './types.ts';

interface Step {
  label: string;
  patches: Patch[];
  inverse: Patch[];
}

export class History {
  private past: Step[] = [];
  private future: Step[] = [];
  private gesture: { base: Project; step: Step } | null = null;
  project: Project;

  constructor(project: Project) {
    this.project = project;
  }

  run(name: string, params?: unknown): unknown {
    const r = execute(this.project, name, params);
    if (r.patches.length === 0) return r.result;
    this.project = r.project;
    if (this.gesture) {
      this.gesture.step.patches.push(...r.patches);
      this.gesture.step.inverse.unshift(...r.inverse);
    } else {
      this.push({ label: name, patches: r.patches, inverse: r.inverse });
    }
    return r.result;
  }

  private push(step: Step): void {
    this.past.push(step);
    if (this.past.length > 300) this.past.shift();
    this.future = [];
  }

  /** Start grouping. Calling again first restores the state at the start. */
  begin(label: string): void {
    if (this.gesture) this.project = this.gesture.base;
    this.gesture = { base: this.gesture?.base ?? this.project, step: { label, patches: [], inverse: [] } };
  }

  end(): void {
    const g = this.gesture;
    this.gesture = null;
    if (g && g.step.patches.length) this.push(g.step);
  }

  undo(): boolean {
    this.end();
    const step = this.past.pop();
    if (!step) return false;
    this.project = applyPatches(this.project, step.inverse);
    this.future.push(step);
    return true;
  }

  redo(): boolean {
    const step = this.future.pop();
    if (!step) return false;
    this.project = applyPatches(this.project, step.patches);
    this.past.push(step);
    return true;
  }

  get canUndo() {
    return this.past.length > 0;
  }

  get canRedo() {
    return this.future.length > 0;
  }

  reset(project: Project): void {
    this.project = project;
    this.past = [];
    this.future = [];
    this.gesture = null;
  }
}
