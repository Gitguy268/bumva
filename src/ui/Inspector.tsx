import { ANIMATIONS_IN, ANIMATIONS_LOOP, ANIMATIONS_OUT, ASPECTS, FONTS, STICKERS, TEXT_PRESETS, TRANSITIONS } from '../core/design.ts';
import { valueAt } from '../core/keyframes.ts';
import { RATES, fpsValue, toSec } from '../core/time.ts';
import type { BlendMode, Clip, Param, Project } from '../core/types.ts';
import { blurFaces } from './actions.ts';
import { commit, exec, live, run, useSelected, useUI } from './app.ts';
import { Color, Empty, Section, Select, Slider, Toggle } from './controls.tsx';
import { setParam } from './Viewer.tsx';

const patch = (clip: Clip, value: object) => exec('clip.set', { clipId: clip.id, patch: value });
const once = (clip: Clip, value: object) => run('clip.set', { clipId: clip.id, patch: value });

/** A keyframable property: slider plus a diamond that adds or removes a keyframe. */
export function Animated({ clip, param, label, min, max, step, reset, format }: {
  clip: Clip; param: Param; label: string; min: number; max: number; step?: number; reset: number; format?: (v: number) => string;
}) {
  const time = useUI((s) => s.time);
  const local = Math.max(0, Math.min(clip.duration, time - clip.start));
  const frames = clip.keyframes[param];
  const here = frames?.some((k) => Math.abs(k.t - local) < 1e7);
  return (
    <Slider
      label={label} min={min} max={max} step={step} reset={reset} format={format} value={valueAt(clip, param, local)}
      onChange={(v) => setParam(clip.id, param, v)}
      extra={
        <button
          className={`diamond ${here ? 'on' : frames ? 'some' : ''}`} aria-label={`${here ? 'Remove' : 'Add'} ${label} keyframe`} title="Keyframe at the playhead"
          onClick={() => run(here ? 'clip.removeKeyframe' : 'clip.keyframe', { clipId: clip.id, param, at: toSec(time) })}
        >◆</button>
      }
    />
  );
}

function ProjectSettings({ project }: { project: Project }) {
  const preset = ASPECTS.find((a) => a.width === project.width && a.height === project.height)?.id ?? '';
  const rate = Object.entries(RATES).find(([, r]) => Math.abs(fpsValue(r) - fpsValue(project.fps)) < 0.001)?.[0] ?? '';
  return (
    <Section title="Project">
      <div className="row">
        <label>Name</label>
        <input aria-label="Project name" value={project.name} onChange={(e) => live('name', () => exec('project.set', { name: e.target.value }))} onBlur={commit} />
      </div>
      <Select label="Shape" value={preset} options={[...(preset ? [] : [['', `${project.width}×${project.height}`] as [string, string]]), ...ASPECTS.map((a) => [a.id, a.name] as [string, string])]}
        onChange={(v) => v && run('project.resize', { preset: v })} />
      <Select label="Frame rate" value={rate} options={[...(rate ? [] : [['', fpsValue(project.fps).toFixed(3)] as [string, string]]), ...Object.keys(RATES)]}
        onChange={(v) => v && run('project.set', { fps: RATES[v] })} />
      <Color label="Background" value={project.background} onChange={(v) => exec('project.set', { background: v })} />
      <p className="hint">Changing the shape keeps your layers in place and makes video fill the frame.</p>
    </Section>
  );
}

function TextSection({ clip }: { clip: Clip }) {
  const t = clip.text!;
  const text = (value: object) => patch(clip, { text: value });
  return (
    <Section title="Text">
      <textarea aria-label="Text" rows={3} value={t.text} onChange={(e) => live('text', () => text({ text: e.target.value }))} onBlur={commit} />
      <Select label="Style" value="" options={[['', 'Choose a preset'], ...TEXT_PRESETS.map((s) => [s.id, s.name] as [string, string])]}
        onChange={(id) => {
          const preset = TEXT_PRESETS.find((s) => s.id === id);
          if (preset) once(clip, { text: { italic: false, uppercase: false, background: '', strokeWidth: 0, shadowBlur: 0, color2: '', letterSpacing: 0, color: '#ffffff', ...preset.style } });
        }} />
      <Select label="Font" value={t.font} options={FONTS} onChange={(v) => once(clip, { text: { font: v } })} />
      <Slider label="Size" min={12} max={500} step={1} reset={96} value={t.size} onChange={(v) => text({ size: v })} />
      <Select label="Weight" value={String(t.weight)} options={['400', '500', '700', '800']} onChange={(v) => once(clip, { text: { weight: Number(v) } })} />
      <Select label="Align" value={t.align} options={['left', 'center', 'right']} onChange={(v) => once(clip, { text: { align: v } })} />
      <Toggle label="Italic" value={t.italic} onChange={(v) => once(clip, { text: { italic: v } })} />
      <Toggle label="All caps" value={t.uppercase} onChange={(v) => once(clip, { text: { uppercase: v } })} />
      <Color label="Colour" value={t.color} onChange={(v) => text({ color: v })} />
      <Color label="Gradient to" value={t.color2} optional onChange={(v) => text({ color2: v })} />
      <Color label="Background" value={t.background} optional onChange={(v) => text({ background: v })} />
      <Color label="Outline" value={t.stroke} onChange={(v) => text({ stroke: v })} />
      <Slider label="Outline width" min={0} max={40} step={1} value={t.strokeWidth} onChange={(v) => text({ strokeWidth: v })} />
      <Color label="Glow / shadow" value={t.shadow} onChange={(v) => text({ shadow: v })} />
      <Slider label="Shadow blur" min={0} max={100} step={1} value={t.shadowBlur} onChange={(v) => text({ shadowBlur: v })} />
      <Slider label="Letter spacing" min={-5} max={40} step={0.5} value={t.letterSpacing} onChange={(v) => text({ letterSpacing: v })} />
      <Slider label="Line height" min={0.8} max={2} step={0.05} reset={1.15} value={t.lineHeight} onChange={(v) => text({ lineHeight: v })} />
      <Slider label="Wrap width" min={0.2} max={1} step={0.01} reset={0.86} value={t.maxWidth} onChange={(v) => text({ maxWidth: v })} />
    </Section>
  );
}

function animation(clip: Clip, key: 'animIn' | 'animOut' | 'animLoop', label: string, ids: string[]) {
  const current = clip[key];
  return (
    <>
      <Select label={label} value={current?.id ?? ''} options={['', ...ids]} onChange={(id) => once(clip, { [key]: id ? { id } : null })} />
      {current && (
        <Slider label={`${label} length`} min={0.1} max={key === 'animLoop' ? 6 : 3} step={0.05} reset={0.5} value={toSec(current.duration)}
          format={(v) => `${v.toFixed(2)}s`} onChange={(v) => patch(clip, { [key]: { id: current.id, duration: v } })} />
      )}
    </>
  );
}

export function AudioClipControls({ clip }: { clip: Clip }) {
  return (
    <>
      <Animated clip={clip} param="volume" label="Volume" min={-60} max={18} step={0.5} reset={0} format={(v) => `${v.toFixed(1)} dB`} />
      <Slider label="Pan" min={-1} max={1} value={clip.pan} onChange={(v) => patch(clip, { pan: v })} />
      <Slider label="Fade in" min={0} max={Math.min(10, toSec(clip.duration))} step={0.05} value={toSec(clip.fadeIn)} format={(v) => `${v.toFixed(2)}s`} onChange={(v) => patch(clip, { fadeIn: v })} />
      <Slider label="Fade out" min={0} max={Math.min(10, toSec(clip.duration))} step={0.05} value={toSec(clip.fadeOut)} format={(v) => `${v.toFixed(2)}s`} onChange={(v) => patch(clip, { fadeOut: v })} />
      <Slider label="Noise reduction" min={0} max={1} value={clip.denoise} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => patch(clip, { denoise: v })} />
      <Toggle label="Mute" value={clip.muted} onChange={(v) => once(clip, { muted: v })} />
    </>
  );
}

export function Inspector() {
  const project = useUI((s) => s.project);
  const clip = useSelected();
  if (!clip) {
    return (
      <div className="inspector">
        <ProjectSettings project={project} />
        <Empty>Select a clip on the timeline or in the picture to change it.</Empty>
      </div>
    );
  }
  const asset = clip.assetId ? project.assets[clip.assetId] : undefined;
  const track = project.tracks.find((t) => t.clips.some((c) => c.id === clip.id))!;
  const visual = track.kind === 'video';
  const index = track.clips.findIndex((c) => c.id === clip.id);
  const prev = track.clips[index - 1];
  const touching = prev && prev.start + prev.duration === clip.start;

  if (clip.type === 'caption') {
    return (
      <div className="inspector">
        <Section title="Caption">
          <textarea aria-label="Caption text" rows={3} value={clip.text?.text ?? ''} onChange={(e) => live('caption', () => patch(clip, { text: { text: e.target.value } }))} onBlur={commit} />
          <p className="hint">All captions share one style. Change it in the Captions workspace.</p>
        </Section>
      </div>
    );
  }

  return (
    <div className="inspector" key={clip.id}>
      <h2>{clip.name}</h2>
      {clip.type === 'text' && clip.text && <TextSection clip={clip} />}
      {clip.shape && (
        <Section title="Shape">
          <Slider label="Width" min={4} max={4000} step={2} reset={360} value={clip.shape.width} onChange={(v) => patch(clip, { shape: { width: v } })} />
          <Slider label="Height" min={4} max={4000} step={2} reset={360} value={clip.shape.height} onChange={(v) => patch(clip, { shape: { height: v } })} />
          <Color label="Fill" value={clip.shape.fill} onChange={(v) => patch(clip, { shape: { fill: v } })} />
          <Color label="Gradient to" value={clip.shape.fill2} optional onChange={(v) => patch(clip, { shape: { fill2: v } })} />
          <Color label="Outline" value={clip.shape.stroke} onChange={(v) => patch(clip, { shape: { stroke: v } })} />
          <Slider label="Outline width" min={0} max={60} step={1} value={clip.shape.strokeWidth} onChange={(v) => patch(clip, { shape: { strokeWidth: v } })} />
          <Slider label="Corners" min={0} max={200} step={1} reset={24} value={clip.shape.radius} onChange={(v) => patch(clip, { shape: { radius: v } })} />
        </Section>
      )}
      {clip.sticker && (
        <Section title="Sticker">
          <Select label="Shape" value={clip.sticker.id} options={Object.keys(STICKERS)} onChange={(v) => once(clip, { sticker: { id: v } })} />
          <Color label="Colour" value={clip.sticker.color} onChange={(v) => patch(clip, { sticker: { color: v } })} />
          <Slider label="Size" min={20} max={1600} step={2} reset={220} value={clip.sticker.size} onChange={(v) => patch(clip, { sticker: { size: v } })} />
        </Section>
      )}
      {clip.solid && (
        <Section title="Fill">
          <Color label="Colour" value={clip.solid.color} onChange={(v) => patch(clip, { solid: { color: v } })} />
          <Color label="Gradient to" value={clip.solid.color2} optional onChange={(v) => patch(clip, { solid: { color2: v } })} />
        </Section>
      )}

      {visual && (
        <Section title="Position and size">
          <Animated clip={clip} param="x" label="X" min={-project.width} max={project.width} step={1} reset={0} />
          <Animated clip={clip} param="y" label="Y" min={-project.height} max={project.height} step={1} reset={0} />
          <Animated clip={clip} param="scale" label="Scale" min={0.05} max={5} reset={1} format={(v) => `${Math.round(v * 100)}%`} />
          <Animated clip={clip} param="rotation" label="Rotation" min={-180} max={180} step={1} reset={0} format={(v) => `${Math.round(v)}°`} />
          <Animated clip={clip} param="opacity" label="Opacity" min={0} max={1} reset={1} format={(v) => `${Math.round(v * 100)}%`} />
          <Select label="Blend" value={clip.blend} options={['normal', 'multiply', 'screen', 'overlay', 'add', 'darken', 'lighten', 'difference', 'softlight'] as BlendMode[]} onChange={(v) => once(clip, { blend: v })} />
          {clip.type === 'media' && <Select label="Fit" value={clip.fit} options={[['contain', 'Fit inside'], ['cover', 'Fill frame'], ['fill', 'Stretch']]} onChange={(v) => once(clip, { fit: v })} />}
          <Toggle label="Flip across" value={clip.flipH} onChange={(v) => once(clip, { flipH: v })} />
          <Toggle label="Flip down" value={clip.flipV} onChange={(v) => once(clip, { flipV: v })} />
        </Section>
      )}

      {visual && clip.type === 'media' && (
        <Section title="Crop and green screen" open={false}>
          {(['left', 'right', 'top', 'bottom'] as const).map((side) => (
            <Slider key={side} label={`Crop ${side}`} min={0} max={0.9} value={clip.crop[side]} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => patch(clip, { crop: { [side]: v } })} />
          ))}
          <Toggle label="Green screen" value={Boolean(clip.chroma)} onChange={(v) => once(clip, { chroma: v ? {} : null })} />
          {clip.chroma && (
            <>
              <Color label="Key colour" value={clip.chroma.color} onChange={(v) => patch(clip, { chroma: { color: v } })} />
              <Slider label="Similarity" min={0} max={1} reset={0.35} value={clip.chroma.similarity} onChange={(v) => patch(clip, { chroma: { similarity: v } })} />
              <Slider label="Smoothness" min={0} max={1} reset={0.1} value={clip.chroma.smoothness} onChange={(v) => patch(clip, { chroma: { smoothness: v } })} />
              <Slider label="Spill removal" min={0} max={1} reset={0.5} value={clip.chroma.spill} onChange={(v) => patch(clip, { chroma: { spill: v } })} />
            </>
          )}
        </Section>
      )}

      {visual && clip.type === 'media' && (
        <Section title="Faces" open={clip.faceBlur}>
          <Toggle label="Blur faces" value={clip.faceBlur} onChange={(v) => (v ? void blurFaces(clip.id) : once(clip, { faceBlur: false }))} />
          {clip.faceBlur && !asset?.faces
            ? <button onClick={() => void blurFaces(clip.id)}>Find the faces in the new file</button>
            : <p className="hint">Found on this computer. Watch the result before you share it: a face can be missed. Timelines for other editors still point to the original file.</p>}
        </Section>
      )}

      {visual && (
        <Section title="Animation and transition" open={clip.type !== 'media'}>
          {animation(clip, 'animIn', 'In', ANIMATIONS_IN)}
          {animation(clip, 'animOut', 'Out', ANIMATIONS_OUT)}
          {animation(clip, 'animLoop', 'Loop', ANIMATIONS_LOOP)}
          {touching ? (
            <>
              <Select label="Transition in" value={clip.transition?.type ?? ''} options={['', ...TRANSITIONS]} onChange={(type) => run('clip.transition', { clipId: clip.id, type })} />
              {clip.transition && (
                <Slider label="Transition length" min={0.1} max={3} step={0.05} reset={0.6} value={toSec(clip.transition.duration)} format={(v) => `${v.toFixed(2)}s`}
                  onChange={(v) => exec('clip.transition', { clipId: clip.id, type: clip.transition!.type, duration: v })} />
              )}
            </>
          ) : <p className="hint">Put this clip right after another to add a transition.</p>}
        </Section>
      )}

      {asset && asset.kind !== 'image' && (
        <Section title="Speed" open={false}>
          <Slider label="Speed" min={0.25} max={4} step={0.05} reset={1} value={clip.speed} format={(v) => `${v.toFixed(2)}×`} onChange={(v) => exec('clip.speed', { clipId: clip.id, speed: v })} />
          <p className="hint">Sound changes pitch with speed. Later clips on this track move to fit.</p>
        </Section>
      )}

      {asset?.hasAudio && (
        <Section title="Sound" open={!visual}>
          <AudioClipControls clip={clip} />
          {visual && asset.kind === 'video' && <button onClick={() => run('clip.detachAudio', { clipId: clip.id })}>Detach audio to its own track</button>}
        </Section>
      )}
    </div>
  );
}
