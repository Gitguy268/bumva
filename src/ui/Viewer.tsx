import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { findClip, projectDuration } from '../core/edit.ts';
import { valueAt } from '../core/keyframes.ts';
import { timecode, toSec } from '../core/time.ts';
import type { Param } from '../core/types.ts';
import { commit, exec, history, live, player, set, useUI } from './app.ts';

/** Change a transform value, keyframing it if that property is already animated. */
export function setParam(clipId: string, param: Param, value: number): void {
  const found = findClip(history.project, clipId);
  if (!found) return;
  if (found.clip.keyframes[param]?.length) {
    exec('clip.keyframe', { clipId, param, value, at: toSec(useUI.getState().time) });
  } else if (param === 'volume') {
    exec('clip.set', { clipId, patch: { volume: value } });
  } else if (param === 'x' || param === 'y' || param === 'scale' || param === 'rotation' || param === 'opacity') {
    exec('clip.set', { clipId, patch: { transform: { [param]: value } } });
  } else {
    exec('clip.set', { clipId, patch: { color: { [param]: value } } });
  }
}

export function Viewer() {
  const { project, time, playing, selection, frame } = useUI();
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 640, height: 360 });
  const [loop, setLoop] = useState(false);
  const aspect = project.width / project.height;

  useEffect(() => {
    player.attach(canvas.current!);
  }, []);

  useEffect(() => {
    const el = stage.current!;
    const fit = () => {
      const width = Math.max(40, el.clientWidth - 24);
      const height = Math.max(40, el.clientHeight - 24);
      const w = Math.min(width, height * aspect);
      setSize({ width: w, height: w / aspect });
    };
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    fit();
    return () => observer.disconnect();
  }, [aspect]);

  useEffect(() => {
    const scale = Math.min(window.devicePixelRatio || 1, project.width / size.width);
    player.setSize(size.width * scale, size.height * scale);
  }, [size, project.width]);

  const k = size.width / project.width;
  const box = selection[0] && !playing && frame ? player.boxes.get(selection[0]) : undefined;

  /** Topmost clip under a point, in project pixels. */
  function hit(x: number, y: number): string | undefined {
    for (const [id, b] of [...player.boxes].reverse()) {
      const dx = x - b.cx;
      const dy = y - b.cy;
      const cos = Math.cos(-b.rotation);
      const sin = Math.sin(-b.rotation);
      if (Math.abs(dx * cos - dy * sin) <= b.width / 2 && Math.abs(dx * sin + dy * cos) <= b.height / 2) return id;
    }
    return undefined;
  }

  function down(e: ReactPointerEvent) {
    if (e.button !== 0) return;
    const rect = canvas.current!.getBoundingClientRect();
    const point = (ev: { clientX: number; clientY: number }) => ({ x: (ev.clientX - rect.left) / k, y: (ev.clientY - rect.top) / k });
    const start = point(e);
    const handle = (e.target as HTMLElement).dataset.handle;
    const id = handle ? selection[0] : hit(start.x, start.y);
    set({ selection: id ? [id] : [] });
    const found = id ? findClip(history.project, id) : null;
    const landed = id ? player.boxes.get(id) : undefined;
    if (!found || !landed || found.track.locked || found.clip.type === 'caption') return;
    e.preventDefault();
    player.pause();
    const at = useUI.getState().time - found.clip.start;
    const from = { x: valueAt(found.clip, 'x', at), y: valueAt(found.clip, 'y', at), scale: valueAt(found.clip, 'scale', at), rotation: valueAt(found.clip, 'rotation', at) };
    let moved = false;
    const move = (m: PointerEvent) => {
      const p = point(m);
      if (!moved && Math.hypot(p.x - start.x, p.y - start.y) * k < 3) return;
      moved = true;
      live('transform', () => {
        if (handle === 'scale') {
          const d0 = Math.hypot(start.x - landed.cx, start.y - landed.cy) || 1;
          setParam(id!, 'scale', Math.max(0.05, (from.scale * Math.hypot(p.x - landed.cx, p.y - landed.cy)) / d0));
        } else if (handle === 'rotate') {
          const angle = (q: { x: number; y: number }) => Math.atan2(q.y - landed.cy, q.x - landed.cx);
          let degrees = from.rotation + ((angle(p) - angle(start)) * 180) / Math.PI;
          if (Math.abs(degrees - Math.round(degrees / 45) * 45) < 3) degrees = Math.round(degrees / 45) * 45;
          setParam(id!, 'rotation', degrees);
        } else {
          let x = from.x + p.x - start.x;
          let y = from.y + p.y - start.y;
          // Snap to the centre lines.
          if (Math.abs(x) < 8 / k) x = 0;
          if (Math.abs(y) < 8 / k) y = 0;
          setParam(id!, 'x', Math.round(x));
          setParam(id!, 'y', Math.round(y));
        }
      });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (moved) commit();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  return (
    <div className="viewer">
      <div className="stage" ref={stage}>
        <div className="screen" style={size} onPointerDown={down}>
          <canvas ref={canvas} aria-label="Video preview" />
          {box && (
            <div className="selection-box" style={{ left: (box.cx - box.width / 2) * k, top: (box.cy - box.height / 2) * k, width: box.width * k, height: box.height * k, transform: `rotate(${box.rotation}rad)` }}>
              <span data-handle="rotate" className="dot rotate" />
              <span data-handle="scale" className="dot scale" />
            </div>
          )}
        </div>
      </div>
      <div className="transport">
        <output className="timecode">{timecode(time, project.fps)}</output>
        <div className="buttons">
          <button title="Start (Home)" aria-label="Go to start" onClick={() => player.seek(0)}>⏮</button>
          <button title="Back one frame (←)" aria-label="Back one frame" onClick={() => player.step(-1)}>◂</button>
          <button className="play" title="Play or pause (Space)" aria-label={playing ? 'Pause' : 'Play'} onClick={() => player.toggle()}>{playing ? '❚❚' : '►'}</button>
          <button title="Forward one frame (→)" aria-label="Forward one frame" onClick={() => player.step(1)}>▸</button>
          <button title="End (End)" aria-label="Go to end" onClick={() => player.seek(projectDuration(project))}>⏭</button>
          <button className={loop ? 'on' : ''} aria-pressed={loop} title="Loop" onClick={() => { player.loop = !loop; setLoop(!loop); }}>Loop</button>
          <button title="Full screen" onClick={() => void canvas.current!.requestFullscreen()}>Full screen</button>
        </div>
        <output className="timecode dim">{timecode(projectDuration(project), project.fps)}</output>
      </div>
    </div>
  );
}
