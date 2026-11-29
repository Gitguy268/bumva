import { useEffect, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { saveProjectFile, commit, importFiles, live, exec, redo, set, setTheme, startOver, undo, openProjectFile, toast, message, useUI, type Workspace } from './app.ts';
import { useBridge } from './api.ts';
import { Dialogs } from './Dialogs.tsx';
import { Inspector } from './Inspector.tsx';
import { AudioPanel } from './panels/Audio.tsx';
import { CaptionStylePanel, TranscriptPanel } from './panels/Captions.tsx';
import { Grade, Looks, Scopes } from './panels/Color.tsx';
import { CutPanel } from './panels/CutPanel.tsx';
import { Library } from './panels/Library.tsx';
import { onKey } from './shortcuts.ts';
import { Timeline } from './Timeline.tsx';
import { Viewer } from './Viewer.tsx';

const WORKSPACES: [Workspace, string][] = [['design', 'Design'], ['edit', 'Edit'], ['cut', 'Cut'], ['color', 'Colour'], ['audio', 'Audio'], ['captions', 'Captions']];

function TopBar() {
  const { workspace, canUndo, canRedo, saved, theme } = useUI();
  const name = useUI((s) => s.project.name);
  const bridge = useBridge((s) => s.status);
  return (
    <header className="topbar">
      <span className="brand"><img src="./icon.svg" alt="" width="22" height="22" /> Bumva</span>
      <input className="project-name" aria-label="Project name" value={name} onChange={(e) => live('name', () => exec('project.set', { name: e.target.value }))} onBlur={commit} />
      <span className="saved" role="status">{saved ? 'Saved on this computer' : 'Saving…'}</span>
      <nav className="workspaces" aria-label="Workspaces">
        {WORKSPACES.map(([id, label]) => <button key={id} className={workspace === id ? 'on' : ''} aria-pressed={workspace === id} onClick={() => set({ workspace: id })}>{label}</button>)}
      </nav>
      <div className="actions">
        <button title="Undo (⌘Z)" aria-label="Undo" disabled={!canUndo} onClick={undo}>↶</button>
        <button title="Redo (⇧⌘Z)" aria-label="Redo" disabled={!canRedo} onClick={redo}>↷</button>
        <button title="Start a new project" onClick={() => confirm('Start a new project? Save this one first if you want to keep it.') && void startOver()}>New</button>
        <label className="button" title="Open a .bumva project">Open<input type="file" accept=".bumva,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) openProjectFile(f).catch((err) => toast(message(err), 'error')); }} /></label>
        <button title="Download the project file (⌘S)" onClick={saveProjectFile}>Save</button>
        <button className={bridge === 'connected' ? 'on' : ''} title="Agent control (MCP)" onClick={() => set({ dialog: 'agent' })}>Agent</button>
        <button title="Light or dark" aria-label="Switch theme" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? '☀' : '☾'}</button>
        <button title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts" onClick={() => set({ dialog: 'help' })}>?</button>
        <button className="primary" onClick={() => set({ dialog: 'export' })}>Export</button>
      </div>
    </header>
  );
}

function JobOverlay() {
  const job = useUI((s) => s.job);
  if (!job) return null;
  return (
    <div className="job" role="alertdialog" aria-label={job.label}>
      <div>
        <p>{job.label}</p>
        <progress max={1} value={job.fraction} />
        <span>{Math.round(job.fraction * 100)}%</span>
        <button onClick={job.cancel}>Cancel</button>
      </div>
    </div>
  );
}

export function App() {
  const workspace = useUI((s) => s.workspace);
  const toasts = useUI((s) => s.toasts);
  const [timelineHeight, setTimelineHeight] = useState(280);
  const [over, setOver] = useState(false);

  useEffect(() => {
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function resize(e: ReactPointerEvent) {
    const startY = e.clientY;
    const start = timelineHeight;
    const move = (m: PointerEvent) => setTimelineHeight(Math.max(160, Math.min(window.innerHeight - 260, start + startY - m.clientY)));
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  const left = workspace === 'cut' ? <CutPanel /> : workspace === 'color' ? <Looks /> : workspace === 'captions' ? <TranscriptPanel />
    : <Library key={workspace === 'design' ? 'design' : 'media'} initial={workspace === 'design' ? 'templates' : 'media'} />;
  const right = workspace === 'color' ? <Grade /> : workspace === 'audio' ? <AudioPanel /> : workspace === 'captions' ? <CaptionStylePanel /> : <Inspector />;

  return (
    <div
      className="app"
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }}
      onDragLeave={(e) => { if (!e.relatedTarget) setOver(false); }}
      onDrop={(e) => { setOver(false); if (!e.dataTransfer.files.length) return; e.preventDefault(); void importFiles(e.dataTransfer.files); }}
    >
      <TopBar />
      <main className={`middle ${workspace}`}>
        <aside className="left">{left}</aside>
        <div className="center">
          <Viewer />
          {workspace === 'color' && <Scopes />}
        </div>
        <aside className="right">{right}</aside>
      </main>
      <div className="resizer" role="separator" aria-orientation="horizontal" onPointerDown={resize} />
      <div className="bottom" style={{ height: timelineHeight }}><Timeline /></div>
      {over && <div className="drop-overlay">Drop to import</div>}
      <JobOverlay />
      <Dialogs />
      <div className="toasts" aria-live="polite">{toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}</div>
    </div>
  );
}
