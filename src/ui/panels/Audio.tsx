import { useEffect, useRef, useState } from 'react';
import { gainToDb } from '../../core/audio/dsp.ts';
import { defaultEffect } from '../../core/defaults.ts';
import type { AudioEffect, Track } from '../../core/types.ts';
import { measureLoudness } from '../actions.ts';
import { exec, player, run, toast, useSelected, useUI, withJob } from '../app.ts';
import { Empty, Section, Slider } from '../controls.tsx';
import { AudioClipControls } from '../Inspector.tsx';

const PARAMS: Record<AudioEffect['type'], [key: string, label: string, min: number, max: number, step: number][]> = {
  eq: [['highpass', 'Low cut Hz', 0, 300, 5], ['low', 'Bass dB', -18, 18, 0.5], ['mid', 'Mid dB', -18, 18, 0.5], ['midFreq', 'Mid Hz', 200, 6000, 50], ['high', 'Treble dB', -18, 18, 0.5]],
  compressor: [['threshold', 'Threshold dB', -60, 0, 1], ['ratio', 'Ratio', 1, 20, 0.5], ['attack', 'Attack ms', 0.5, 100, 0.5], ['release', 'Release ms', 10, 1000, 10], ['makeup', 'Make-up dB', 0, 24, 0.5]],
  limiter: [['ceiling', 'Ceiling dB', -12, 0, 0.1], ['release', 'Release ms', 10, 500, 10]],
  gate: [['threshold', 'Threshold dB', -80, -10, 1], ['release', 'Release ms', 10, 600, 10]],
  reverb: [['size', 'Room size', 0, 1, 0.01], ['mix', 'Mix', 0, 1, 0.01]],
  delay: [['time', 'Time s', 0.02, 2, 0.01], ['feedback', 'Feedback', 0, 0.9, 0.01], ['mix', 'Mix', 0, 1, 0.01]],
  declick: [],
};

const NAMES: Record<AudioEffect['type'], string> = { eq: 'Equaliser', compressor: 'Compressor', limiter: 'Limiter', gate: 'Noise gate', reverb: 'Reverb', delay: 'Echo', declick: 'Clean vinyl/tape' };

function Meter({ trackId }: { trackId: string }) {
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    let raf = 0;
    let shown = 0;
    const draw = () => {
      const level = player.playing ? (player.levels[trackId] ?? 0) : 0;
      shown = Math.max(level, shown * 0.9);
      if (bar.current) bar.current.style.height = `${Math.max(0, Math.min(1, (gainToDb(shown) + 60) / 60)) * 100}%`;
      raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [trackId]);
  return <div className="meter"><i ref={bar} /></div>;
}

function Strip({ track, active, onPick }: { track: Track; active: boolean; onPick: () => void }) {
  const set = (value: object) => exec('track.set', { trackId: track.id, ...value });
  return (
    <div className={`strip${active ? ' active' : ''}`}>
      <button className="strip-name" onClick={onPick} title="Show this track's effects">{track.name}</button>
      <Meter trackId={track.id} />
      <Slider label="Gain" min={-60} max={12} step={0.5} value={track.gain} format={(v) => `${v.toFixed(1)}`} onChange={(gain) => set({ gain })} />
      <Slider label="Pan" min={-1} max={1} value={track.pan} onChange={(pan) => set({ pan })} />
      <div className="segmented">
        <button className={track.muted ? 'on' : ''} aria-pressed={track.muted} onClick={() => run('track.set', { trackId: track.id, muted: !track.muted })}>Mute</button>
        <button className={track.solo ? 'on' : ''} aria-pressed={track.solo} onClick={() => run('track.set', { trackId: track.id, solo: !track.solo })}>Solo</button>
      </div>
    </div>
  );
}

export function AudioPanel() {
  const project = useUI((s) => s.project);
  const clip = useSelected();
  const tracks = project.tracks.filter((t) => t.kind !== 'caption');
  const [picked, setPicked] = useState('');
  const track = tracks.find((t) => t.id === picked) ?? tracks.find((t) => clip && t.clips.includes(clip)) ?? tracks[0];
  const [loudness, setLoudness] = useState<{ lufs: number; peakDb: number } | null>(null);
  const asset = clip?.assetId ? project.assets[clip.assetId] : undefined;
  const write = (effects: AudioEffect[]) => exec('track.setEffects', { trackId: track!.id, effects });

  const measure = (target?: number) => withJob('Measuring loudness', async (report, signal) => {
    let result = await measureLoudness(report, signal);
    if (!Number.isFinite(result.lufs)) throw new Error('The mix is silent');
    if (target !== undefined) {
      // The limiter can take a little off, so correct twice.
      for (let pass = 0; pass < 2 && Math.abs(target - result.lufs) > 0.2; pass++) {
        const gain = Math.max(-60, Math.min(12, useUI.getState().project.masterGain + target - result.lufs));
        exec('project.set', { masterGain: Math.round(gain * 10) / 10 });
        result = await measureLoudness(report, signal);
      }
      toast(`The mix is now ${result.lufs.toFixed(1)} LUFS`);
    }
    setLoudness(result);
  });

  return (
    <div className="inspector">
      <Section title="Mixer">
        <div className="mixer">{tracks.map((t) => <Strip key={t.id} track={t} active={t === track} onPick={() => setPicked(t.id)} />)}</div>
        <Slider label="Master dB" min={-60} max={12} step={0.1} value={project.masterGain} onChange={(masterGain) => exec('project.set', { masterGain })} />
      </Section>
      <Section title="Loudness">
        {loudness && <p className="loudness"><strong>{loudness.lufs.toFixed(1)} LUFS</strong> integrated, peak {loudness.peakDb.toFixed(1)} dBFS</p>}
        <button onClick={() => measure()}>Measure the mix</button>
        <button onClick={() => measure(-14)}>Normalise to -14 LUFS (online video)</button>
        <button onClick={() => measure(-23)}>Normalise to -23 LUFS (broadcast)</button>
      </Section>
      {track && (
        <Section title={`Effects on ${track.name}`}>
          {track.effects.map((effect, i) => (
            <div className="effect" key={`${effect.type}${i}`}>
              <header>
                <label><input type="checkbox" checked={effect.enabled} onChange={(e) => run('track.setEffects', { trackId: track.id, effects: track.effects.map((x, j) => (j === i ? { ...x, enabled: e.target.checked } : x)) })} /> {NAMES[effect.type]}</label>
                <button className="small" aria-label={`Remove ${NAMES[effect.type]}`} onClick={() => run('track.setEffects', { trackId: track.id, effects: track.effects.filter((_, j) => j !== i) })}>×</button>
              </header>
              {PARAMS[effect.type].map(([key, label, min, max, step]) => (
                <Slider key={key} label={label} min={min} max={max} step={step} reset={defaultEffect(effect.type).params[key]} value={effect.params[key]!}
                  onChange={(v) => write(track.effects.map((x, j) => (j === i ? { ...x, params: { ...x.params, [key]: v } } : x)))} />
              ))}
            </div>
          ))}
          <div className="grid two">
            {(Object.keys(NAMES) as AudioEffect['type'][]).map((type) => (
              <button key={type} onClick={() => run('track.setEffects', { trackId: track.id, effects: [...track.effects, defaultEffect(type)] })}>+ {NAMES[type]}</button>
            ))}
          </div>
        </Section>
      )}
      <Section title="Selected clip">
        {clip && asset?.hasAudio ? <AudioClipControls clip={clip} /> : <Empty>Select a clip with sound.</Empty>}
      </Section>
    </div>
  );
}
