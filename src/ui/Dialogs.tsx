import { useEffect, useRef, useState, type ReactNode } from 'react';
import { projectDuration } from '../core/edit.ts';
import { edl, fcp7xml, fcpxml, otio } from '../core/interchange/index.ts';
import { clockLabel } from '../core/time.ts';
import { planExport } from '../engine/exporter.ts';
import { exportAndDownload } from './actions.ts';
import { connectAgent, disconnectAgent, useBridge } from './api.ts';
import { download, saveProjectFile, set, useUI } from './app.ts';
import { Select } from './controls.tsx';

function Modal({ title, children }: { title: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current!.showModal(), []);
  return (
    <dialog ref={ref} onClose={() => set({ dialog: null })} onClick={(e) => e.target === ref.current && ref.current.close()} aria-label={title}>
      <div className="dialog-body">
        <header>
          <h2>{title}</h2>
          <button aria-label="Close" onClick={() => ref.current!.close()}>×</button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

const close = () => set({ dialog: null });

function ExportDialog() {
  const project = useUI((s) => s.project);
  const [format, setFormat] = useState<'mp4' | 'webm' | 'wav'>('mp4');
  const [height, setHeight] = useState(String(project.height));
  const [quality, setQuality] = useState<'medium' | 'high' | 'max'>('high');
  const [note, setNote] = useState('');
  const duration = projectDuration(project);
  const short = Math.min(project.width, project.height);
  // "1080p" means the short side, so vertical video keeps its width.
  const sizes = [short, 1080, 720, 480].filter((v, i, all) => v <= short && all.indexOf(v) === i);
  const toHeight = (side: number) => Math.round((side * project.height) / short);

  useEffect(() => {
    let live = true;
    if (format === 'wav') {
      setNote('48 kHz 16-bit stereo, the mix only.');
      return;
    }
    planExport(project, format, Number(height)).then(
      (plan) => live && setNote(`${plan.width}×${plan.height}, ${plan.video.toUpperCase()} video and ${plan.audio.toUpperCase()} audio. ${plan.note}`),
      (error) => live && setNote(String(error.message ?? error)),
    );
    return () => { live = false; };
  }, [format, height, project]);

  const text = (content: string, name: string) => download(new Blob([content], { type: 'text/plain' }), name);
  const png = () => document.querySelector<HTMLCanvasElement>('.screen canvas')?.toBlob((blob) => blob && download(blob, `${project.name}-frame.png`), 'image/png');

  return (
    <Modal title="Export">
      <Select label="Format" value={format} options={[['mp4', 'MP4 video'], ['webm', 'WebM video'], ['wav', 'WAV audio only']]} onChange={setFormat} />
      {format !== 'wav' && (
        <>
          <Select label="Size" value={height} options={sizes.map((s) => [String(toHeight(s)), `${s}p`] as [string, string])} onChange={setHeight} />
          <Select label="Quality" value={quality} options={[['medium', 'Smaller file'], ['high', 'High'], ['max', 'Highest']]} onChange={setQuality} />
        </>
      )}
      <p className="hint">{clockLabel(duration)} long. {note}</p>
      <button className="primary" disabled={!duration} onClick={() => { close(); void exportAndDownload({ format, quality, height: Number(height) }); }}>Export</button>
      <h3>Hand over to another editor</h3>
      <p className="hint">Cuts, timing and speed of your media. Titles, effects and colour stay in Bumva.</p>
      <div className="grid two">
        <button onClick={() => text(fcp7xml(project), `${project.name}.xml`)}>Premiere / Resolve XML</button>
        <button onClick={() => text(fcpxml(project), `${project.name}.fcpxml`)}>Final Cut FCPXML</button>
        <button onClick={() => text(edl(project), `${project.name}.edl`)}>EDL</button>
        <button onClick={() => text(otio(project), `${project.name}.otio`)}>OpenTimelineIO</button>
      </div>
      <h3>Other</h3>
      <div className="grid two">
        <button onClick={png}>This frame as PNG</button>
        <button onClick={saveProjectFile}>Project file (.bumva)</button>
      </div>
    </Modal>
  );
}

function AgentDialog() {
  const { status, detail, calls } = useBridge();
  const [token, setToken] = useState('');
  const [port, setPort] = useState('8721');
  return (
    <Modal title="Agent control">
      <p>Let an MCP client such as Claude Code edit this project. Nothing outside this computer can connect, and it stays off until you press Connect.</p>
      <ol>
        <li>In a clone of the Bumva repository, run <code>npm ci</code>, then register the bridge with your agent:
          <pre>claude mcp add bumva -- node /path/to/bumva/mcp/server.mjs --media ~/Videos</pre>
        </li>
        <li>Get the pairing token: <pre>node mcp/server.mjs --show-token</pre></li>
        <li>Paste it here and connect.</li>
      </ol>
      <div className="row"><label>Token</label><input type="password" aria-label="Pairing token" value={token} onChange={(e) => setToken(e.target.value.trim())} /></div>
      <div className="row"><label>Port</label><input aria-label="Bridge port" inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))} /></div>
      {status === 'connected'
        ? <button onClick={disconnectAgent}>Disconnect</button>
        : <button className="primary" disabled={!token || status === 'connecting'} onClick={() => connectAgent(Number(port), token)}>Connect</button>}
      <p role="status" className={status === 'error' ? 'error-text' : 'hint'}>
        {status === 'connected' ? `Connected. ${calls} calls so far.` : status === 'connecting' ? 'Connecting…' : detail || 'Off.'}
      </p>
      {location.protocol === 'https:' && <p className="hint">On the hosted site your browser may ask for permission to reach localhost (in Brave: the site's localhost access setting). Running Bumva locally avoids that.</p>}
    </Modal>
  );
}

const KEYS: [string, string][] = [
  ['Space or K', 'Play and pause'], ['J / L', 'Back one second / play'], ['← →', 'One frame (Shift: one second)'], ['Home / End', 'Start / end'],
  ['S', 'Split at the playhead'], ['⌫', 'Delete'], ['Shift ⌫', 'Delete and close the gap'], ['⌘/Ctrl D', 'Duplicate'], ['⌘/Ctrl Z', 'Undo'],
  ['Shift ⌘/Ctrl Z', 'Redo'], ['⌘/Ctrl S', 'Save the project file'], ['M', 'Marker'], ['V C B N Y U', 'Select, razor, ripple, roll, slip, slide'],
  ['Q / W', 'Ripple-trim the start / end to the playhead'], ['↑ ↓', 'Previous / next edit'], ['+ / −', 'Zoom the timeline'],
];

function HelpDialog() {
  return (
    <Modal title="Keyboard shortcuts">
      <table><tbody>{KEYS.map(([key, what]) => <tr key={key}><td><kbd>{key}</kbd></td><td>{what}</td></tr>)}</tbody></table>
    </Modal>
  );
}

export function Dialogs() {
  const dialog = useUI((s) => s.dialog);
  return dialog === 'export' ? <ExportDialog /> : dialog === 'agent' ? <AgentDialog /> : dialog === 'help' ? <HelpDialog /> : null;
}
