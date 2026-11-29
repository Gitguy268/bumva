import { useMemo, useState } from 'react';
import { LANGUAGES, SPEECH_MODELS } from '../../ai/models.ts';
import { FONTS } from '../../core/design.ts';
import { captionCues, srt, vtt } from '../../core/interchange/index.ts';
import { isFiller, rangesForWords, timelineWords } from '../../core/transcript.ts';
import { applyRanges, transcribeAsset } from '../actions.ts';
import { download, exec, importFiles, message, player, run, set, toast, useUI, withJob } from '../app.ts';
import { Color, Empty, Section, Select, Slider } from '../controls.tsx';

export function TranscriptPanel() {
  const project = useUI((s) => s.project);
  const time = useUI((s) => s.time);
  const words = useMemo(() => timelineWords(project), [project]);
  const [range, setRange] = useState<[number, number] | null>(null);
  const [model, setModel] = useState(SPEECH_MODELS[1]!.id);
  const [language, setLanguage] = useState('english');
  const picked = range ? [Math.min(...range), Math.max(...range)] : null;
  const fillers = words.flatMap((w, i) => (isFiller(w.text) ? [i] : []));

  // Media used on the timeline that has sound and no transcript yet.
  const waiting = [...new Set(project.tracks.flatMap((t) => t.clips).map((c) => c.assetId))]
    .filter((id): id is string => Boolean(id && project.assets[id]?.hasAudio && !project.assets[id]?.transcript));

  const transcribeAll = (ids: string[]) => withJob('Transcribing', async (report, signal) => {
    let total = 0;
    for (const id of ids) total += await transcribeAsset(id, model, language, report, signal);
    toast(total ? `Found ${total} words` : 'No speech found');
  });

  const remove = (indices: number[]) => {
    try {
      applyRanges(rangesForWords(words, indices));
      setRange(null);
      set({ selection: [] });
    } catch (error) {
      toast(message(error), 'error');
    }
  };
  const selectedIndices = picked ? Array.from({ length: picked[1]! - picked[0]! + 1 }, (_, i) => picked[0]! + i) : [];

  return (
    <div className="panel-body">
      <Section title="Speech to text">
        <Select label="Model" value={model} options={SPEECH_MODELS.map((m) => [m.id, m.name] as [string, string])} onChange={setModel} />
        <Select label="Language" value={language} options={LANGUAGES} onChange={setLanguage} />
        <button className="primary" disabled={!waiting.length} onClick={() => transcribeAll(waiting)}>
          {waiting.length ? `Transcribe ${waiting.length} file${waiting.length > 1 ? 's' : ''}` : words.length ? 'Everything is transcribed' : 'Add media with speech first'}
        </button>
        <p className="hint">Runs in your browser. The model downloads once from Hugging Face; your audio is never uploaded.</p>
      </Section>
      <Section title="Transcript">
        {words.length ? (
          <>
            <p className="hint">Click a word to jump there. Shift-click to select a run, then delete it to cut the video.</p>
            <div className="transcript" tabIndex={0} onKeyDown={(e) => { if ((e.key === 'Delete' || e.key === 'Backspace') && selectedIndices.length) { e.preventDefault(); e.stopPropagation(); remove(selectedIndices); } }}>
              {words.map((w, i) => (
                <button
                  key={`${w.clipId}-${w.start}-${i}`}
                  className={`word${picked && i >= picked[0]! && i <= picked[1]! ? ' picked' : ''}${isFiller(w.text) ? ' filler' : ''}${time >= w.start && time < w.end ? ' now' : ''}`}
                  onClick={(e) => { setRange(e.shiftKey && range ? [range[0], i] : [i, i]); if (!e.shiftKey) player.seek(w.start); e.currentTarget.focus(); }}
                >{w.text}</button>
              ))}
            </div>
            <button disabled={!selectedIndices.length} onClick={() => remove(selectedIndices)}>Cut the selected words</button>
            <button disabled={!fillers.length} onClick={() => remove(fillers)}>Remove {fillers.length} filler word{fillers.length === 1 ? '' : 's'}</button>
          </>
        ) : <Empty>No transcript yet.</Empty>}
      </Section>
    </div>
  );
}

export function CaptionStylePanel() {
  const project = useUI((s) => s.project);
  const style = project.captionStyle;
  const cues = captionCues(project);
  const [maxWords, setMaxWords] = useState(7);
  const write = (captionStyle: object) => exec('project.set', { captionStyle });
  const once = (captionStyle: object) => run('project.set', { captionStyle });
  const file = (kind: 'srt' | 'vtt') => download(new Blob([(kind === 'srt' ? srt : vtt)(cues)], { type: 'text/plain' }), `${project.name}.${kind}`);
  return (
    <div className="inspector">
      <Section title="Captions">
        <div className="row slider">
          <label>Words each</label>
          <input type="range" aria-label="Words per caption" min={1} max={14} value={maxWords} onChange={(e) => setMaxWords(Number(e.target.value))} />
          <output>{maxWords}</output>
        </div>
        <button className="primary" onClick={() => run('captions.generate', { maxWords, maxChars: Math.max(12, maxWords * 6) }) !== undefined && toast(`Made captions. Edit them on the caption track.`)}>Make captions from the transcript</button>
        <label className="file-button">Import SRT or VTT<input type="file" accept=".srt,.vtt" hidden onChange={(e) => { void importFiles(e.target.files ?? []); e.target.value = ''; }} /></label>
        <div className="segmented">
          <button disabled={!cues.length} onClick={() => file('srt')}>Save SRT</button>
          <button disabled={!cues.length} onClick={() => file('vtt')}>Save VTT</button>
        </div>
        <p className="hint">{cues.length} captions on the timeline. After cutting words, make them again to keep them in step.</p>
      </Section>
      <Section title="Style">
        <Select label="Show" value={style.mode} options={[['line', 'A line, current word lit'], ['word', 'One word at a time']]} onChange={(mode) => once({ mode })} />
        <Select label="Font" value={style.font} options={FONTS} onChange={(font) => once({ font })} />
        <Slider label="Size" min={20} max={240} step={1} reset={64} value={style.size} onChange={(size) => write({ size })} />
        <Slider label="Height on screen" min={0.05} max={0.95} step={0.01} reset={0.82} value={style.position} onChange={(position) => write({ position })} />
        <Color label="Text" value={style.color} onChange={(color) => write({ color })} />
        <Color label="Current word" value={style.highlight} onChange={(highlight) => write({ highlight })} />
        <Color label="Outline" value={style.stroke} onChange={(stroke) => write({ stroke })} />
        <Slider label="Outline width" min={0} max={30} step={1} reset={8} value={style.strokeWidth} onChange={(strokeWidth) => write({ strokeWidth })} />
        <Color label="Background" value={style.background} optional onChange={(background) => write({ background })} />
        <button onClick={() => once({ uppercase: !style.uppercase })}>{style.uppercase ? 'Normal case' : 'All caps'}</button>
      </Section>
    </div>
  );
}
