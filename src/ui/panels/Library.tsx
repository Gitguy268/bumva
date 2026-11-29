import { useRef, useState } from 'react';
import { SFX } from '../../core/audio/sfx.ts';
import { SHAPES, STICKERS, TEMPLATES, TEXT_PRESETS, TRANSITIONS } from '../../core/design.ts';
import { clockLabel, toSec } from '../../core/time.ts';
import type { Asset } from '../../core/types.ts';
import { addSound } from '../actions.ts';
import { addAsset, exec, importFiles, relink, removeAsset, run, set, toast, message, useSelected, useUI } from '../app.ts';
import { Empty } from '../controls.tsx';
import { loadDemo } from '../demo.ts';

function AssetCard({ asset }: { asset: Asset }) {
  const missing = useUI((s) => s.missing.includes(asset.id));
  const picker = useRef<HTMLInputElement>(null);
  return (
    <li className="asset" draggable onDragStart={(e) => e.dataTransfer.setData('application/x-bumva-asset', asset.id)}>
      <button className="asset-main" onClick={() => (missing ? picker.current!.click() : addAsset(asset))} title={missing ? 'Choose the file again' : 'Add to the timeline (or drag it there)'}>
        <span className={`badge ${asset.kind}`}>{asset.kind === 'video' ? 'Video' : asset.kind === 'audio' ? 'Audio' : 'Image'}</span>
        <strong>{asset.name}</strong>
        <small>
          {missing ? 'Missing. Click to relink' : [asset.duration ? clockLabel(asset.duration) : '', asset.width ? `${asset.width}×${asset.height}` : '', asset.transcript ? 'transcribed' : ''].filter(Boolean).join(' · ')}
        </small>
      </button>
      <button className="small" aria-label={`Remove ${asset.name}`} title="Remove from the project (and its clips)" onClick={() => removeAsset(asset.id)}>×</button>
      <input ref={picker} type="file" hidden onChange={(e) => e.target.files?.[0] && void relink(asset.id, e.target.files[0])} />
    </li>
  );
}

function MediaTab() {
  const assets = useUI((s) => s.project.assets);
  const empty = useUI((s) => !s.project.tracks.some((t) => t.clips.length));
  const list = Object.values(assets);
  return (
    <>
      <label className="drop-target">
        <strong>Import media</strong>
        <span>Video, audio, images, SRT or .bumva. Or drop files anywhere.</span>
        <input type="file" multiple accept="video/*,audio/*,image/*,.mkv,.srt,.vtt,.bumva" onChange={(e) => { void importFiles(e.target.files ?? []); e.target.value = ''; }} />
      </label>
      {list.length ? <ul className="assets">{list.map((a) => <AssetCard key={a.id} asset={a} />)}</ul> : <Empty>Nothing imported yet. Your files stay on this computer.</Empty>}
      {empty && <button className="primary" onClick={() => loadDemo()}>Try a demo project</button>}
    </>
  );
}

function TemplatesTab() {
  return (
    <div className="grid two">
      {TEMPLATES.map((t) => (
        <button key={t.id} className="card" style={{ background: `linear-gradient(135deg, ${t.swatch[0]}, ${t.swatch[0]} 55%, ${t.swatch[1]})` }}
          onClick={() => run('template.apply', { templateId: t.id, at: toSec(useUI.getState().time) })}>
          <span>{t.name}</span>
        </button>
      ))}
    </div>
  );
}

const at = () => toSec(useUI.getState().time);
const added = (id: unknown) => typeof id === 'string' && set({ selection: [id] });

function TextTab() {
  return (
    <div className="grid one">
      {TEXT_PRESETS.map((t) => (
        <button key={t.id} className="text-card" onClick={() => added(run('clip.add', { type: 'text', text: t.name, style: t.style, start: at() }))}
          style={{
            fontFamily: t.style.font, fontWeight: t.style.weight, fontStyle: t.style.italic ? 'italic' : 'normal', textTransform: t.style.uppercase ? 'uppercase' : 'none',
            color: t.style.color === 'transparent' ? 'transparent' : (t.style.color ?? '#fff'), background: t.style.background || '#15161c',
            WebkitTextStroke: t.style.strokeWidth ? `1px ${t.style.stroke}` : undefined, textShadow: t.style.shadowBlur ? `0 0 10px ${t.style.shadow}` : undefined,
          }}>
          {t.name}
        </button>
      ))}
    </div>
  );
}

function ElementsTab() {
  const icons: Record<string, string> = { rect: '■', ellipse: '●', triangle: '▲', star: '★', line: '▬', arrow: '➤', heart: '♥', bubble: '💬' };
  return (
    <>
      <h3>Shapes</h3>
      <div className="grid four">{SHAPES.map((s) => <button key={s} className="tile" title={s} aria-label={`Add ${s}`} onClick={() => added(run('clip.add', { type: 'shape', shape: s, start: at() }))}>{icons[s]}</button>)}</div>
      <h3>Stickers</h3>
      <div className="grid four">
        {Object.entries(STICKERS).map(([id, path]) => (
          <button key={id} className="tile" title={id} aria-label={`Add ${id} sticker`} onClick={() => added(run('clip.add', { type: 'sticker', sticker: id, start: at() }))}>
            <svg viewBox="0 0 100 100" width="28" height="28"><path d={path} fill="currentColor" fillRule="evenodd" /></svg>
          </button>
        ))}
      </div>
      <h3>Backgrounds</h3>
      <div className="grid four">
        {[['#111827', ''], ['#ffffff', ''], ['#ef4444', '#f97316'], ['#6d5efc', '#ff7a90'], ['#0ea5e9', '#22c55e'], ['#000000', '#1e3a8a'], ['#f4efe6', ''], ['#16a34a', '#064e3b']].map(([color, color2]) => (
          <button key={`${color}${color2}`} className="tile" aria-label={`Add background ${color} ${color2}`} style={{ background: color2 ? `linear-gradient(135deg, ${color}, ${color2})` : color }}
            onClick={() => added(run('clip.add', { type: 'solid', color, color2, start: at() }))} />
        ))}
      </div>
    </>
  );
}

function TransitionsTab() {
  const clip = useSelected();
  const apply = (type: string) => {
    const { project } = useUI.getState();
    try {
      if (clip) {
        exec('clip.transition', { clipId: clip.id, type });
        return;
      }
      // Nothing selected: apply to every cut where clips touch.
      let n = 0;
      for (const track of project.tracks) {
        if (track.kind !== 'video') continue;
        track.clips.forEach((c, i) => {
          const prev = track.clips[i - 1];
          if (prev && prev.start + prev.duration === c.start) {
            exec('clip.transition', { clipId: c.id, type });
            n++;
          }
        });
      }
      toast(n ? `Added to ${n} cut${n > 1 ? 's' : ''}` : 'No two clips touch yet', n ? 'info' : 'error');
    } catch (error) {
      toast(message(error), 'error');
    }
  };
  return (
    <>
      <p className="hint">{clip ? 'Adds to the start of the selected clip.' : 'With nothing selected, adds to every cut.'}</p>
      <div className="grid two">{TRANSITIONS.map((t) => <button key={t} onClick={() => apply(t)}>{t.replace('-', ' ')}</button>)}</div>
    </>
  );
}

function SoundsTab() {
  return (
    <>
      <p className="hint">Synthesised by Bumva, free to use anywhere. Added at the playhead.</p>
      <div className="grid two">{SFX.map((s) => <button key={s} onClick={() => void addSound(s)}>{s}</button>)}</div>
    </>
  );
}

const TABS = { media: MediaTab, templates: TemplatesTab, text: TextTab, elements: ElementsTab, transitions: TransitionsTab, sounds: SoundsTab };
export type LibraryTab = keyof typeof TABS;

export function Library({ initial }: { initial: LibraryTab }) {
  const [tab, setTab] = useState<LibraryTab>(initial);
  const Tab = TABS[tab];
  return (
    <div className="library">
      <nav className="tabs" aria-label="Library">
        {(Object.keys(TABS) as LibraryTab[]).map((id) => (
          <button key={id} className={tab === id ? 'on' : ''} aria-pressed={tab === id} onClick={() => setTab(id)}>{id}</button>
        ))}
      </nav>
      <div className="panel-body"><Tab /></div>
    </div>
  );
}
