import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { LOOKS } from '../../core/design.ts';
import { parseCube } from '../../core/lut.ts';
import { curve } from '../../core/scene.ts';
import type { Clip, CurvePoint, Wheel } from '../../core/types.ts';
import { commit, exec, live, message, player, run, toast, useSelected, useUI } from '../app.ts';
import { Empty, Section, Select, Slider } from '../controls.tsx';
import { Animated } from '../Inspector.tsx';

const color = (clip: Clip, value: object) => exec('clip.set', { clipId: clip.id, patch: { color: value } });

function useVisual(): Clip | undefined {
  const clip = useSelected();
  const project = useUI((s) => s.project);
  if (!clip || clip.type === 'caption') return undefined;
  return project.tracks.find((t) => t.clips.includes(clip))?.kind === 'video' ? clip : undefined;
}

export function Looks() {
  const clip = useVisual();
  const luts = useUI((s) => s.project.luts);
  if (!clip) return <div className="panel-body"><Empty>Select a picture clip to grade it.</Empty></div>;
  const load = async (file: File) => {
    try {
      const lut = parseCube(await file.text());
      const id = run('lut.add', { name: file.name.replace(/\.cube$/i, ''), ...lut }) as string | undefined;
      if (id) run('clip.set', { clipId: clip.id, patch: { color: { lut: id } } });
    } catch (error) {
      toast(message(error), 'error');
    }
  };
  return (
    <div className="panel-body">
      <Section title="Looks">
        <div className="grid two">
          <button className={!clip.color.look ? 'on' : ''} onClick={() => run('clip.look', { clipId: clip.id, look: '' })}>None</button>
          {LOOKS.map((l) => <button key={l.id} className={clip.color.look === l.id ? 'on' : ''} onClick={() => run('clip.look', { clipId: clip.id, look: l.id })}>{l.name}</button>)}
        </div>
        {clip.color.look && <Slider label="Strength" min={0} max={1} reset={1} value={clip.color.lookAmount} onChange={(v) => color(clip, { lookAmount: v })} />}
      </Section>
      <Section title="LUT">
        <Select label="Applied" value={clip.color.lut} options={[['', 'None'], ...Object.values(luts).map((l) => [l.id, l.name] as [string, string])]} onChange={(lut) => run('clip.set', { clipId: clip.id, patch: { color: { lut } } })} />
        <label className="file-button">Load a .cube file<input type="file" accept=".cube" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void load(f); }} /></label>
      </Section>
      <button onClick={() => run('clip.resetColor', { clipId: clip.id })}>Reset all colour</button>
    </div>
  );
}

function WheelControl({ label, value, onChange }: { label: string; value: Wheel; onChange: (v: Wheel) => void }) {
  const size = 96;
  function down(e: ReactPointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const move = (m: { clientX: number; clientY: number }) => {
      let x = ((m.clientX - box.left) / box.width) * 2 - 1;
      let y = -(((m.clientY - box.top) / box.height) * 2 - 1);
      const d = Math.hypot(x, y);
      if (d > 1) { x /= d; y /= d; }
      live(label, () => onChange({ ...value, x: x * 0.5, y: y * 0.5 }));
    };
    move(e);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); commit(); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
  return (
    <div className="wheel">
      <span>{label}</span>
      <div className="disc" role="slider" aria-label={`${label} colour wheel`} aria-valuenow={value.x} tabIndex={0} style={{ width: size, height: size }} onPointerDown={down}
        onDoubleClick={() => { live(label, () => onChange({ x: 0, y: 0, l: 0 })); commit(); }}>
        <i style={{ left: `${50 + value.x * 100}%`, top: `${50 - value.y * 100}%` }} />
      </div>
      <input type="range" aria-label={`${label} brightness`} min={-0.5} max={0.5} step={0.005} value={value.l}
        onChange={(e) => live(label, () => onChange({ ...value, l: Number(e.target.value) }))} onPointerUp={commit} onKeyUp={commit} />
    </div>
  );
}

function Curves({ clip }: { clip: Clip }) {
  const [channel, setChannel] = useState<'master' | 'r' | 'g' | 'b'>('master');
  const points = clip.color.curves[channel];
  const f = curve(points);
  const path = Array.from({ length: 65 }, (_, i) => `${i ? 'L' : 'M'}${(i / 64) * 200},${200 - Math.max(0, Math.min(1, f(i / 64))) * 200}`).join(' ');
  const write = (next: CurvePoint[]) => color(clip, { curves: { [channel]: next } });
  function down(e: ReactPointerEvent<SVGSVGElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const at = (m: { clientX: number; clientY: number }) => ({ x: Math.max(0, Math.min(1, (m.clientX - box.left) / box.width)), y: Math.max(0, Math.min(1, 1 - (m.clientY - box.top) / box.height)) });
    const p = at(e);
    let index = points.findIndex((q) => Math.abs(q.x - p.x) < 0.06 && Math.abs(q.y - p.y) < 0.1);
    let list = points.map((q) => ({ ...q }));
    if (index < 0) {
      list = [...list, p].sort((a, b) => a.x - b.x);
      index = list.findIndex((q) => q.x === p.x);
    }
    const end = index === 0 || index === list.length - 1;
    const move = (m: { clientX: number; clientY: number }) => {
      const q = at(m);
      const next = list.map((v) => ({ ...v }));
      const lo = next[index - 1]?.x ?? 0;
      const hi = next[index + 1]?.x ?? 1;
      next[index] = { x: end ? next[index]!.x : Math.max(lo + 0.01, Math.min(hi - 0.01, q.x)), y: q.y };
      live('curve', () => write(next));
    };
    move(e);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); commit(); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
  return (
    <>
      <div className="segmented">
        {(['master', 'r', 'g', 'b'] as const).map((c) => <button key={c} className={channel === c ? 'on' : ''} onClick={() => setChannel(c)}>{c === 'master' ? 'All' : c.toUpperCase()}</button>)}
        <button onClick={() => run('clip.set', { clipId: clip.id, patch: { color: { curves: { [channel]: [{ x: 0, y: 0 }, { x: 1, y: 1 }] } } } })}>Reset</button>
      </div>
      <svg className={`curves ${channel}`} viewBox="0 0 200 200" onPointerDown={down} aria-label="Curves editor">
        <path d="M0,50H200M0,100H200M0,150H200M50,0V200M100,0V200M150,0V200" className="guide" />
        <path d={path} className="line" />
        {points.map((p, i) => <circle key={i} cx={p.x * 200} cy={200 - p.y * 200} r="5" />)}
      </svg>
      <p className="hint">Click to add a point, drag to shape.</p>
    </>
  );
}

export function Grade() {
  const clip = useVisual();
  if (!clip) return <div className="inspector"><Empty>Select a picture clip to grade it.</Empty></div>;
  const c = clip.color;
  const slider = (key: 'highlights' | 'shadows' | 'vignette' | 'sharpen', label: string, min: number) => (
    <Slider label={label} min={min} max={1} value={c[key]} onChange={(v) => color(clip, { [key]: v })} />
  );
  return (
    <div className="inspector" key={clip.id}>
      <Section title="Light and colour">
        <Animated clip={clip} param="exposure" label="Exposure" min={-1} max={1} reset={0} />
        <Animated clip={clip} param="contrast" label="Contrast" min={-1} max={1} reset={0} />
        {slider('highlights', 'Highlights', -1)}
        {slider('shadows', 'Shadows', -1)}
        <Animated clip={clip} param="saturation" label="Saturation" min={-1} max={1} reset={0} />
        <Animated clip={clip} param="temperature" label="Warmth" min={-1} max={1} reset={0} />
        <Animated clip={clip} param="tint" label="Tint" min={-1} max={1} reset={0} />
      </Section>
      <Section title="Colour wheels">
        <div className="wheels">
          <WheelControl label="Lift" value={c.lift} onChange={(lift) => color(clip, { lift })} />
          <WheelControl label="Gamma" value={c.gamma} onChange={(gamma) => color(clip, { gamma })} />
          <WheelControl label="Gain" value={c.gain} onChange={(gain) => color(clip, { gain })} />
        </div>
      </Section>
      <Section title="Curves"><Curves clip={clip} /></Section>
      <Section title="Detail" open={false}>
        {slider('sharpen', 'Sharpen', 0)}
        <Animated clip={clip} param="blur" label="Blur" min={0} max={1} reset={0} />
        {slider('vignette', 'Vignette', 0)}
      </Section>
    </div>
  );
}

/** Histogram, waveform and vectorscope of the picture on screen. */
export function Scopes() {
  const frame = useUI((s) => s.frame);
  const histogram = useRef<HTMLCanvasElement>(null);
  const wave = useRef<HTMLCanvasElement>(null);
  const vector = useRef<HTMLCanvasElement>(null);
  const sample = useRef<CanvasRenderingContext2D | null>(null);
  const last = useRef(0);
  useEffect(() => {
    const source = document.querySelector<HTMLCanvasElement>('.screen canvas');
    if (!source || !source.width) return;
    const now = performance.now();
    if (player.playing && now - last.current < 100) return;
    last.current = now;
    const W = 192;
    const H = 108;
    if (!sample.current) {
      const c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      sample.current = c.getContext('2d', { willReadFrequently: true });
    }
    const ctx = sample.current!;
    ctx.drawImage(source, 0, 0, W, H);
    const data = ctx.getImageData(0, 0, W, H).data;
    const bins = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
    const wf = wave.current!.getContext('2d')!;
    const vs = vector.current!.getContext('2d')!;
    wf.clearRect(0, 0, W, 128);
    vs.clearRect(0, 0, 128, 128);
    wf.fillStyle = 'rgba(120, 255, 160, 0.18)';
    vs.fillStyle = 'rgba(120, 220, 255, 0.25)';
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i]!;
      const g = data[i + 1]!;
      const b = data[i + 2]!;
      bins[0]![r]!++;
      bins[1]![g]!++;
      bins[2]![b]!++;
      const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      wf.fillRect((i / 4) % W, 127 - y / 2, 1, 1);
      vs.fillRect(64 + ((b - y) / 1.8556) * 0.5, 64 - ((r - y) / 1.5748) * 0.5, 1, 1);
    }
    vs.strokeStyle = 'rgba(255,255,255,0.25)';
    vs.beginPath();
    vs.arc(64, 64, 62, 0, Math.PI * 2);
    vs.moveTo(2, 64); vs.lineTo(126, 64); vs.moveTo(64, 2); vs.lineTo(64, 126);
    vs.stroke();
    const hg = histogram.current!.getContext('2d')!;
    hg.clearRect(0, 0, 256, 128);
    hg.globalCompositeOperation = 'lighter';
    // Scale to the tallest bin away from the ends, which spike on black or white.
    const top = Math.max(1, ...bins.flatMap((b) => [...b.slice(1, 255)]));
    ['#e0463c', '#3cc864', '#3c78e0'].forEach((colour, c) => {
      hg.fillStyle = colour;
      bins[c]!.forEach((n, x) => { const h = Math.min(128, (n / top) * 124); hg.fillRect(x, 128 - h, 1, h); });
    });
    hg.globalCompositeOperation = 'source-over';
  }, [frame]);
  return (
    <div className="scopes">
      <figure><canvas ref={histogram} width={256} height={128} /><figcaption>Histogram</figcaption></figure>
      <figure><canvas ref={wave} width={192} height={128} /><figcaption>Waveform</figcaption></figure>
      <figure><canvas ref={vector} width={128} height={128} /><figcaption>Vectorscope</figcaption></figure>
    </div>
  );
}
