import { useEffect, useState } from 'react';
import { clipEnd } from '../../core/edit.ts';
import { dbToLevel, defaultCutOptions, type CutOptions } from '../../core/smartcut.ts';
import { TICKS, clockLabel, toSec } from '../../core/time.ts';
import { getMedia } from '../../engine/media.ts';
import { keyframes, losslessCut, type LosslessResult, type Segment } from '../../engine/lossless.ts';
import { applyRanges, findQuiet } from '../actions.ts';
import { download, message, player, set, toast, useSelected, useUI, withJob } from '../app.ts';
import { Section, Select } from '../controls.tsx';

function useTarget() {
  const selected = useSelected();
  const project = useUI((s) => s.project);
  const usable = (id?: string) => Boolean(id && project.assets[id] && project.assets[id]!.kind !== 'image');
  if (selected && usable(selected.assetId)) return selected;
  return project.tracks.flatMap((t) => t.clips).find((c) => usable(c.assetId));
}

function Knob({ label, value, min, max, step, unit, onChange }: { label: string; value: number; min: number; max: number; step: number; unit: string; onChange: (v: number) => void }) {
  return (
    <div className="row slider">
      <label>{label}</label>
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <output>{value}{unit}</output>
    </div>
  );
}

function SmartCut() {
  const clip = useTarget();
  const preview = useUI((s) => s.preview);
  const [options, setOptions] = useState<CutOptions>(defaultCutOptions());
  const [db, setDb] = useState(-28);
  const [action, setAction] = useState<'cut' | '4' | '8'>('cut');
  const change = (value: Partial<CutOptions>) => {
    setOptions({ ...options, ...value });
    set({ preview: [] });
  };
  const analyse = () => clip && withJob('Listening for quiet parts', async (report) => {
    const ranges = await findQuiet(clip.id, { ...options, threshold: dbToLevel(db) }, report);
    set({ preview: ranges });
    if (!ranges.length) toast('Nothing quiet enough. Raise the level.');
  });
  const apply = () => {
    try {
      applyRanges(preview, action === 'cut' ? undefined : Number(action));
      set({ preview: [], selection: [] });
      player.seek(0);
    } catch (error) {
      toast(message(error), 'error');
    }
  };
  const total = preview.reduce((n, r) => n + r.end - r.start, 0);
  return (
    <Section title="Smart cut">
      <p className="hint">{clip ? <>Looks at <strong>{clip.name}</strong>. Select another clip to change.</> : 'Put a video or audio clip on the timeline first.'}</p>
      <Select label="Detect" value={options.method} options={[['audio', 'Silence'], ['motion', 'Still picture'], ['either', 'Keep if loud or moving'], ['both', 'Keep if loud and moving']]} onChange={(method) => change({ method })} />
      {options.method !== 'motion' && <Knob label="Sound above" value={db} min={-60} max={-6} step={1} unit=" dB" onChange={(v) => { setDb(v); set({ preview: [] }); }} />}
      {options.method !== 'audio' && <Knob label="Motion above" value={Math.round(options.motionThreshold * 1000) / 10} min={0.1} max={20} step={0.1} unit="%" onChange={(v) => change({ motionThreshold: v / 100 })} />}
      <Knob label="Padding before" value={options.marginBefore} min={0} max={1} step={0.05} unit="s" onChange={(marginBefore) => change({ marginBefore })} />
      <Knob label="Padding after" value={options.marginAfter} min={0} max={1} step={0.05} unit="s" onChange={(marginAfter) => change({ marginAfter })} />
      <Knob label="Shortest cut" value={options.minCut} min={0} max={2} step={0.05} unit="s" onChange={(minCut) => change({ minCut })} />
      <Knob label="Shortest keep" value={options.minClip} min={0} max={2} step={0.05} unit="s" onChange={(minClip) => change({ minClip })} />
      <button disabled={!clip} onClick={analyse}>Find quiet parts</button>
      {preview.length > 0 && (
        <div className="result">
          <p><strong>{preview.length}</strong> parts, {clockLabel(total)} in total, marked red on the timeline.</p>
          <Select label="Then" value={action} options={[['cut', 'Cut them out'], ['4', 'Play them 4× faster'], ['8', 'Play them 8× faster']]} onChange={setAction} />
          <button className="primary" onClick={apply}>Apply (one undo step)</button>
        </div>
      )}
    </Section>
  );
}

function Lossless() {
  const clip = useTarget();
  const project = useUI((s) => s.project);
  const asset = clip?.assetId ? project.assets[clip.assetId] : undefined;
  const [keys, setKeys] = useState<number[]>([]);
  const [report, setReport] = useState<LosslessResult['actual']>([]);
  useEffect(() => {
    setKeys([]);
    setReport([]);
    const media = asset && asset.kind === 'video' ? getMedia(asset.id) : undefined;
    if (!media) return;
    let live = true;
    keyframes(media.file).then((k) => live && setKeys(k), () => {});
    return () => { live = false; };
  }, [asset?.id]);

  const segment = (c: NonNullable<typeof clip>): Segment => {
    const a = project.assets[c.assetId!]!;
    const media = getMedia(a.id);
    if (!media) throw new Error(`${a.name} is missing. Relink it first.`);
    // Copied packets are the original picture, with every face in it.
    if (project.tracks.some((t) => t.clips.some((o) => o.assetId === a.id && o.faceBlur))) throw new Error(`${a.name} has blurred faces, and a lossless cut would show them. Use Export instead.`);
    const start = toSec(c.offset);
    return { file: media.file, name: a.name, start, end: start + toSec(c.duration * c.speed) };
  };
  const save = (pick: () => Segment[]) => withJob('Copying without re-encoding', async (progress) => {
    const segments = pick();
    const result = await losslessCut(segments, progress);
    download(result.blob, `${segments[0]!.name.replace(/\.[^.]+$/, '')}-cut.${result.extension}`);
    setReport(result.actual);
    toast('Saved. The picture and sound were copied, not re-encoded.');
  });
  // Every media clip of the first track that has any, in timeline order.
  const sequence = () => {
    const track = project.tracks.find((t) => t.clips.some((c) => c.type === 'media' && project.assets[c.assetId!]?.kind !== 'image'));
    return (track?.clips ?? []).filter((c) => c.type === 'media' && project.assets[c.assetId!]?.kind !== 'image');
  };
  const inPoint = clip ? toSec(clip.offset) : 0;
  const before = [...keys].reverse().find((k) => k <= inPoint + 1e-3);
  return (
    <Section title="Lossless cut and join">
      <p className="hint">Saves the trimmed parts by copying the original data: instant, no quality loss. Effects, titles, colour and speed changes are not included.</p>
      {clip && asset && (
        <>
          <p className="hint">
            Selected: {clockLabel(clip.offset)} to {clockLabel(clip.offset + clip.duration * clip.speed)} of {asset.name}.
            {before !== undefined && inPoint - before > 0.05 && <> The picture can only start on a keyframe, so it will start {(inPoint - before).toFixed(2)}s earlier.</>}
          </p>
          {keys.length > 1 && (
            <>
              <div className="keyframe-map" title="Keyframes in this file">
                {keys.map((k) => <button key={k} style={{ left: `${(k / toSec(asset.duration)) * 100}%` }} aria-label={`Keyframe at ${k.toFixed(2)} seconds`}
                  onClick={() => { const t = clip.start + Math.round((k * TICKS - clip.offset) / clip.speed); if (t >= clip.start && t <= clipEnd(clip)) player.seek(t); }} />)}
              </div>
              <p className="hint">{keys.length} keyframes, about one every {(toSec(asset.duration) / keys.length).toFixed(1)}s.</p>
            </>
          )}
          <button onClick={() => save(() => [segment(clip)])}>Save the selected part</button>
          <button disabled={sequence().length < 2} onClick={() => save(() => sequence().map(segment))}>Join all {sequence().length} parts on the track</button>
        </>
      )}
      {report.length > 0 && (
        <ul className="report">
          {report.map((r, i) => <li key={i}>Part {i + 1}: asked for {r.requestedStart.toFixed(2)}s, got {r.start.toFixed(2)}s to {r.end.toFixed(2)}s</li>)}
        </ul>
      )}
    </Section>
  );
}

export function CutPanel() {
  useEffect(() => () => void set({ preview: [] }), []);
  return (
    <div className="panel-body">
      <SmartCut />
      <Lossless />
    </div>
  );
}
