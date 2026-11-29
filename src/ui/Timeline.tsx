import { memo, useEffect, useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { clipEnd, nearestSnap, projectDuration, snapPoints } from '../core/edit.ts';
import { TICKS, clockLabel, toSec } from '../core/time.ts';
import type { Clip, Track } from '../core/types.ts';
import { getMedia, peaks, thumbnails, PEAKS_PER_SECOND } from '../engine/media.ts';
import { addAsset, commit, exec, fitZoom, get, history, live, player, run, set, useUI, type Tool } from './app.ts';

const HEAD = 150;
const HEIGHT = { video: 58, audio: 46, caption: 34 };

/** Top layer first, then audio. */
const displayOrder = (tracks: Track[]) => [
  ...tracks.filter((t) => t.kind === 'caption'),
  ...tracks.filter((t) => t.kind === 'video').reverse(),
  ...tracks.filter((t) => t.kind === 'audio'),
];

function Waveform({ clip, width, height }: { clip: Clip; width: number; height: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const asset = useUI((s) => s.project.assets[clip.assetId!]);
  const missing = useUI((s) => s.missing.length);
  useEffect(() => {
    const media = asset && getMedia(asset.id);
    if (!media || !asset) return;
    let live = true;
    void peaks(media, asset).then((data) => {
      const canvas = ref.current;
      if (!live || !canvas) return;
      const w = Math.max(1, Math.min(4000, Math.round(width)));
      canvas.width = w;
      canvas.height = height;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = getComputedStyle(canvas).color;
      const from = toSec(clip.offset) * PEAKS_PER_SECOND;
      const span = toSec(clip.duration * clip.speed) * PEAKS_PER_SECOND;
      for (let x = 0; x < w; x++) {
        let peak = 0;
        const a = Math.floor(from + (x / w) * span);
        const b = Math.max(a + 1, Math.floor(from + ((x + 1) / w) * span));
        for (let i = a; i < b; i++) peak = Math.max(peak, data[i] ?? 0);
        const h = Math.max(1, Math.sqrt(peak) * height);
        ctx.fillRect(x, (height - h) / 2, 1, h);
      }
    });
    return () => { live = false; };
  }, [asset, clip.offset, clip.duration, clip.speed, Math.round(width / 4), height, missing]);
  return <canvas ref={ref} className="wave" style={{ height }} />;
}

function Thumbs({ clip }: { clip: Clip }) {
  const asset = useUI((s) => s.project.assets[clip.assetId!]);
  const missing = useUI((s) => s.missing.length);
  const [urls, setUrls] = useState<string[]>([]);
  useEffect(() => {
    const media = asset && getMedia(asset.id);
    if (!media || !asset) return;
    let live = true;
    void thumbnails(media, asset).then((list) => live && setUrls(list));
    return () => { live = false; };
  }, [asset?.id, missing]);
  if (!urls.length || !asset) return null;
  const first = asset.duration ? Math.min(urls.length - 1, Math.floor((clip.offset / asset.duration) * urls.length)) : 0;
  return <div className="thumbs" style={{ backgroundImage: `url(${urls[first]})` }} />;
}

const ClipView = memo(function ClipView({ clip, trackKind, zoom, selected, height }: { clip: Clip; trackKind: Track['kind']; zoom: number; selected: boolean; height: number }) {
  const asset = useUI((s) => (clip.assetId ? s.project.assets[clip.assetId] : undefined));
  const missing = useUI((s) => (clip.assetId ? s.missing.includes(clip.assetId) : false));
  const width = toSec(clip.duration) * zoom;
  const px = (ticks: number) => toSec(ticks) * zoom;
  const keys = [...new Set(Object.values(clip.keyframes).flatMap((list) => list!.map((k) => k.t)))];
  const kind = trackKind === 'audio' ? 'audio' : clip.type;
  return (
    <div className={`clip clip-${kind}${selected ? ' selected' : ''}${missing ? ' missing' : ''}`} data-clip={clip.id} style={{ left: px(clip.start), width: Math.max(2, width) }}>
      {clip.type === 'media' && asset?.hasVideo && trackKind !== 'audio' && <Thumbs clip={clip} />}
      {clip.type === 'media' && asset?.hasAudio && !clip.muted && <Waveform clip={clip} width={width} height={trackKind === 'audio' ? height - 8 : 18} />}
      <span className="clip-name">
        {missing ? 'Missing: ' : ''}{clip.type === 'caption' ? clip.text?.text : clip.name}
        {clip.speed !== 1 && <em> {Number(clip.speed.toFixed(2))}×</em>}
      </span>
      {clip.transition && <span className="transition-mark" style={{ width: px(clip.transition.duration) }} title={`Transition: ${clip.transition.type}`} />}
      {clip.fadeIn > 0 && <span className="fade in" style={{ width: px(clip.fadeIn) }} />}
      {clip.fadeOut > 0 && <span className="fade out" style={{ width: px(clip.fadeOut) }} />}
      {keys.map((t) => <span key={t} className="keyframe" style={{ left: px(t) }} />)}
      <span className="handle left" data-edge="in" />
      <span className="handle right" data-edge="out" />
    </div>
  );
});

const TOOLS: [Tool, string, string][] = [
  ['select', 'Select', 'V'], ['razor', 'Razor', 'C'], ['ripple', 'Ripple', 'B'], ['roll', 'Roll', 'N'], ['slip', 'Slip', 'Y'], ['slide', 'Slide', 'U'],
];

export function Timeline() {
  const { project, zoom, time, selection, tool, snapping, preview, playing } = useUI();
  const scroll = useRef<HTMLDivElement>(null);
  const [snapLine, setSnapLine] = useState<number | null>(null);
  const tracks = displayOrder(project.tracks);
  const length = Math.max(toSec(projectDuration(project)) + 10, 30);
  const width = length * zoom;
  const ticksAt = (clientX: number) => {
    const box = scroll.current!.getBoundingClientRect();
    return Math.max(0, Math.round(((clientX - box.left + scroll.current!.scrollLeft - HEAD) / zoom) * TICKS));
  };
  const snap = (t: number, exclude: string[]) => {
    if (!get().snapping) return { t, hit: false };
    const hit = nearestSnap([...snapPoints(history.project, exclude), get().time], t, (8 / zoom) * TICKS);
    return { t: hit ?? t, hit: hit !== null };
  };

  // Keep the playhead in view while playing.
  useEffect(() => {
    const el = scroll.current;
    if (!el || !playing) return;
    const x = toSec(time) * zoom + HEAD;
    if (x > el.scrollLeft + el.clientWidth - 40 || x < el.scrollLeft + HEAD) el.scrollLeft = x - HEAD - 40;
  }, [time, playing, zoom]);

  useEffect(() => {
    const el = scroll.current!;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const before = (e.clientX - el.getBoundingClientRect().left + el.scrollLeft - HEAD) / get().zoom;
      const next = Math.max(4, Math.min(400, get().zoom * Math.exp(-e.deltaY / 200)));
      set({ zoom: next });
      const offset = e.clientX - el.getBoundingClientRect().left - HEAD;
      requestAnimationFrame(() => { el.scrollLeft = before * next - offset; });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  function drag(move: (e: PointerEvent) => void, done?: () => void) {
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setSnapLine(null);
      done?.();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  function scrub(e: ReactPointerEvent) {
    player.pause();
    player.seek(snap(ticksAt(e.clientX), []).t);
    drag((m) => player.seek(snap(ticksAt(m.clientX), []).t));
  }

  function down(e: ReactPointerEvent) {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    const el = target.closest<HTMLElement>('[data-clip]');
    if (!el) {
      if (target.closest('.lane')) {
        set({ selection: [] });
        scrub(e);
      }
      return;
    }
    const id = el.dataset.clip!;
    const track = project.tracks.find((t) => t.clips.some((c) => c.id === id))!;
    const clip = track.clips.find((c) => c.id === id)!;
    const edge = target.dataset.edge as 'in' | 'out' | undefined;
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    const picked = additive ? (selection.includes(id) ? selection.filter((x) => x !== id) : [...selection, id]) : selection.includes(id) ? selection : [id];
    set({ selection: picked });
    if (tool === 'razor') {
      run('clip.split', { clipId: id, at: toSec(snap(ticksAt(e.clientX), [id]).t) });
      return;
    }
    if (track.locked) return;
    e.preventDefault();
    const startX = e.clientX;
    const grab = ticksAt(e.clientX);
    let moved = false;
    const ripple = tool === 'ripple' || e.altKey;
    drag((m) => {
      if (!moved && Math.abs(m.clientX - startX) < 3) return;
      moved = true;
      const delta = ticksAt(m.clientX) - grab;
      live('drag', () => {
        if (edge) {
          const from = edge === 'in' ? clip.start : clipEnd(clip);
          const { t, hit } = snap(from + delta, [id]);
          setSnapLine(hit ? t : null);
          if (tool === 'roll') {
            const i = track.clips.indexOf(clip);
            const cut = edge === 'in' ? clip : track.clips[i + 1];
            if (cut) exec('clip.roll', { clipId: cut.id, to: toSec(t) });
          } else {
            exec('clip.trim', { clipId: id, edge, to: toSec(t), ripple });
          }
        } else if (tool === 'slip') {
          exec('clip.slip', { clipId: id, delta: toSec(-delta) });
        } else if (tool === 'slide') {
          exec('clip.slide', { clipId: id, delta: toSec(delta) });
        } else {
          // Snap whichever end is closer to something.
          const head = snap(clip.start + delta, [id]);
          const tail = snap(clipEnd(clip) + delta, [id]);
          const start = head.hit ? head.t : tail.hit ? tail.t - clip.duration : head.t;
          setSnapLine(head.hit ? head.t : tail.hit ? tail.t : null);
          const lane = document.elementsFromPoint(m.clientX, m.clientY).find((n) => (n as HTMLElement).dataset?.track) as HTMLElement | undefined;
          const into = lane?.dataset.track;
          const kind = project.tracks.find((t) => t.id === into)?.kind;
          exec('clip.move', { clipId: id, start: toSec(Math.max(0, start)), ...(into && kind === track.kind && { trackId: into }) });
        }
      });
    }, () => {
      if (moved) commit();
      else if (!additive) set({ selection: [id] });
    });
  }

  function drop(e: DragEvent, trackId: string) {
    const assetId = e.dataTransfer.getData('application/x-bumva-asset');
    if (!assetId) return;
    e.preventDefault();
    const asset = project.assets[assetId];
    const track = project.tracks.find((t) => t.id === trackId)!;
    if (!asset) return;
    const fits = track.kind !== 'caption' && (track.kind === 'audio') === (asset.kind === 'audio');
    addAsset(asset, toSec(snap(ticksAt(e.clientX), []).t), fits ? trackId : undefined);
  }

  // Ruler ticks at a readable spacing.
  const step = [0.1, 0.5, 1, 2, 5, 10, 30, 60, 120, 300, 600].find((s) => s * zoom >= 70) ?? 1200;
  const marks = Array.from({ length: Math.min(2000, Math.ceil(length / step)) }, (_, i) => i * step);
  const selected = selection[0];

  return (
    <div className="timeline">
      <div className="timeline-bar">
        {TOOLS.map(([id, name, key]) => (
          <button key={id} className={tool === id ? 'on' : ''} aria-pressed={tool === id} title={`${name} tool (${key})`} onClick={() => set({ tool: id })}>{name}</button>
        ))}
        <span className="sep" />
        <button title="Split at playhead (S)" onClick={() => run('clip.split', { at: toSec(time), ...(selected && { clipId: selected }) })}>Split</button>
        <button title="Delete (⌫). Shift closes the gap" disabled={!selection.length} onClick={() => run('clip.delete', { clipIds: selection })}>Delete</button>
        <button title="Delete and close the gap (⇧⌫)" disabled={!selection.length} onClick={() => run('clip.delete', { clipIds: selection, ripple: true })}>Ripple delete</button>
        <button title="Copy (⌘D)" disabled={!selected} onClick={() => run('clip.duplicate', { clipId: selected })}>Duplicate</button>
        <button title="Add a marker (M)" onClick={() => run('marker.add', { at: toSec(time) })}>Marker</button>
        <button className={snapping ? 'on' : ''} aria-pressed={snapping} onClick={() => set({ snapping: !snapping })}>Snap</button>
        <span className="grow" />
        <button onClick={() => run('track.add', { kind: 'video' })}>+ Video track</button>
        <button onClick={() => run('track.add', { kind: 'audio' })}>+ Audio track</button>
        <input type="range" aria-label="Timeline zoom" min={Math.log(4)} max={Math.log(400)} step={0.01} value={Math.log(zoom)} onChange={(e) => set({ zoom: Math.exp(Number(e.target.value)) })} />
        <button title="Show the whole timeline" onClick={() => fitZoom(scroll.current!.clientWidth - HEAD)}>Fit</button>
      </div>
      <div className="timeline-scroll" ref={scroll} onPointerDown={down}>
        <div className="timeline-inner" style={{ width: width + HEAD }}>
          <div className="ruler-row">
            <div className="track-head corner">{clockLabel(time)}</div>
            <div className="ruler" style={{ width }} onPointerDown={(e) => { e.stopPropagation(); scrub(e); }}>
              {marks.map((s) => <span key={s} className="mark" style={{ left: s * zoom }}>{clockLabel(s * TICKS)}</span>)}
              {project.markers.map((m) => (
                <button key={m.id} className="marker" style={{ left: toSec(m.t) * zoom, backgroundColor: m.color }} title={`${m.label || 'Marker'} — double-click to remove`}
                  onPointerDown={(e) => { e.stopPropagation(); player.seek(m.t); }} onDoubleClick={() => run('marker.remove', { markerId: m.id })} />
              ))}
            </div>
          </div>
          {tracks.map((track) => (
            <div className={`track-row ${track.kind}`} key={track.id} style={{ height: HEIGHT[track.kind] }}>
              <div className="track-head">
                <span className="track-name" title={track.name}>{track.name}</span>
                <span className="track-buttons">
                  {track.kind !== 'caption' && (
                    <>
                      <button className={track.muted ? 'on' : ''} title="Mute" aria-label={`Mute ${track.name}`} aria-pressed={track.muted} onClick={() => run('track.set', { trackId: track.id, muted: !track.muted })}>M</button>
                      <button className={track.solo ? 'on' : ''} title="Solo" aria-label={`Solo ${track.name}`} aria-pressed={track.solo} onClick={() => run('track.set', { trackId: track.id, solo: !track.solo })}>S</button>
                    </>
                  )}
                  {track.kind !== 'audio' && (
                    <button className={track.hidden ? 'on' : ''} title="Hide" aria-label={`Hide ${track.name}`} aria-pressed={track.hidden} onClick={() => run('track.set', { trackId: track.id, hidden: !track.hidden })}>H</button>
                  )}
                  <button className={track.locked ? 'on' : ''} title="Lock" aria-label={`Lock ${track.name}`} aria-pressed={track.locked} onClick={() => run('track.set', { trackId: track.id, locked: !track.locked })}>L</button>
                  <button className={track.syncLock ? 'on' : ''} title="Follows ripple deletes and smart cuts" aria-label={`Sync lock ${track.name}`} aria-pressed={track.syncLock} onClick={() => run('track.set', { trackId: track.id, syncLock: !track.syncLock })}>⇄</button>
                  {!track.clips.length && <button title="Remove empty track" aria-label={`Remove ${track.name}`} onClick={() => run('track.remove', { trackId: track.id })}>×</button>}
                </span>
              </div>
              <div className="lane" data-track={track.id} style={{ width }} onDragOver={(e) => e.preventDefault()} onDrop={(e) => drop(e, track.id)}>
                {track.clips.map((clip) => (
                  <ClipView key={clip.id} clip={clip} trackKind={track.kind} zoom={zoom} selected={selection.includes(clip.id)} height={HEIGHT[track.kind]} />
                ))}
              </div>
            </div>
          ))}
          <div className="overlay" style={{ left: HEAD, width }}>
            {preview.map((r) => <span key={r.start} className="cut-preview" style={{ left: toSec(r.start) * zoom, width: Math.max(1, toSec(r.end - r.start) * zoom) }} />)}
            {snapLine !== null && <span className="snap-line" style={{ left: toSec(snapLine) * zoom }} />}
            <span className="playhead" style={{ left: toSec(time) * zoom }} />
          </div>
        </div>
      </div>
    </div>
  );
}
