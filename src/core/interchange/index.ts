/** Timeline export to other editors, and caption files. */
import { clipEnd, projectDuration } from '../edit.ts';
import { TICKS, fpsValue, timecode, toFrame, toSec, type Rate } from '../time.ts';
import type { Cue } from '../transcript.ts';
import type { Asset, Clip, Project, Track } from '../types.ts';

const xml = (s: string): string => s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);

interface Media {
  track: Track;
  clip: Clip;
  asset: Asset;
}

/** Only real media goes to other editors; titles and effects do not translate. */
function media(p: Project): Media[] {
  return p.tracks.flatMap((track) =>
    track.clips.flatMap((clip) => {
      const asset = clip.assetId ? p.assets[clip.assetId] : undefined;
      return asset ? [{ track, clip, asset }] : [];
    }));
}

const fileUrl = (name: string) => `file://localhost/${encodeURIComponent(name)}`;
const ntsc = (r: Rate) => (r.den === 1001 ? 'TRUE' : 'FALSE');

/** Final Cut Pro 7 XML, which Premiere and Resolve both import. */
export function fcp7xml(p: Project): string {
  const r = p.fps;
  const rate = `<rate><timebase>${Math.round(fpsValue(r))}</timebase><ntsc>${ntsc(r)}</ntsc></rate>`;
  const f = (t: number) => toFrame(t, r);
  const seen = new Set<string>();
  const file = (a: Asset): string => {
    if (seen.has(a.id)) return `<file id="${xml(a.id)}"/>`;
    seen.add(a.id);
    return `<file id="${xml(a.id)}"><name>${xml(a.name)}</name><pathurl>${fileUrl(a.name)}</pathurl>${rate}<duration>${f(a.duration)}</duration><media>${a.hasVideo ? `<video><samplecharacteristics><width>${a.width}</width><height>${a.height}</height></samplecharacteristics></video>` : ''}${a.hasAudio ? '<audio><channelcount>2</channelcount></audio>' : ''}</media></file>`;
  };
  const item = ({ clip, asset }: Media, kind: string) => {
    const inPoint = f(clip.offset);
    const out = inPoint + f(Math.round(clip.duration * clip.speed));
    const speed = clip.speed === 1 ? '' : `<filter><effect><name>Time Remap</name><effectid>timeremap</effectid><effecttype>motion</effecttype><mediatype>video</mediatype><parameter><parameterid>speed</parameterid><value>${(clip.speed * 100).toFixed(3)}</value></parameter></effect></filter>`;
    return `<clipitem id="${xml(clip.id)}-${kind}"><name>${xml(asset.name)}</name><duration>${f(asset.duration || clip.duration)}</duration>${rate}<start>${f(clip.start)}</start><end>${f(clipEnd(clip))}</end><in>${inPoint}</in><out>${out}</out>${file(asset)}${speed}</clipitem>`;
  };
  const all = media(p);
  const video = p.tracks.filter((t) => t.kind === 'video').map((t) => `<track>${all.filter((m) => m.track === t && m.asset.hasVideo).map((m) => item(m, 'v')).join('')}</track>`).join('');
  const audio = p.tracks.filter((t) => t.kind !== 'caption').map((t) => all.filter((m) => m.track === t && m.asset.hasAudio && !m.clip.muted)).filter((l) => l.length).map((l) => `<track>${l.map((m) => item(m, 'a')).join('')}</track>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n<xmeml version="5"><sequence id="${xml(p.id)}"><name>${xml(p.name)}</name><duration>${f(projectDuration(p))}</duration>${rate}<media><video><format><samplecharacteristics><width>${p.width}</width><height>${p.height}</height>${rate}</samplecharacteristics></format>${video}</video><audio>${audio}</audio></media></sequence></xmeml>\n`;
}

/** FCPXML 1.9: one gap as the spine, every clip connected to it by lane. */
export function fcpxml(p: Project): string {
  const time = (ticks: number) => `${toFrame(ticks, p.fps) * p.fps.den}/${p.fps.num}s`;
  const total = projectDuration(p);
  const all = media(p);
  const assets = [...new Map(all.map((m) => [m.asset.id, m.asset])).values()];
  const resources = assets.map((a) => `<asset id="${xml(a.id)}" name="${xml(a.name)}" start="0s" duration="${a.duration ? time(a.duration) : '0s'}"${a.hasVideo ? ' hasVideo="1" format="r1"' : ''}${a.hasAudio ? ' hasAudio="1"' : ''}><media-rep kind="original-media" src="${fileUrl(a.name)}"/></asset>`).join('');
  let videoLane = 0;
  let audioLane = 0;
  const body = p.tracks.map((track) => {
    const list = all.filter((m) => m.track === track);
    if (!list.length) return '';
    const lane = track.kind === 'audio' ? --audioLane : ++videoLane;
    return list.map(({ clip, asset }) => {
      const retime = clip.speed === 1 ? '' : `<timeMap><timept time="0s" value="0s" interp="linear"/><timept time="${time(clip.duration)}" value="${time(Math.round(clip.duration * clip.speed))}" interp="linear"/></timeMap>`;
      const start = clip.speed === 1 ? clip.offset : Math.round(clip.offset / clip.speed);
      return `<asset-clip ref="${xml(asset.id)}" lane="${lane}" name="${xml(asset.name)}" offset="${time(clip.start)}" start="${time(start)}" duration="${time(clip.duration)}">${retime}</asset-clip>`;
    }).join('');
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE fcpxml>\n<fcpxml version="1.9"><resources><format id="r1" frameDuration="${p.fps.den}/${p.fps.num}s" width="${p.width}" height="${p.height}"/>${resources}</resources><library><event name="Bumva"><project name="${xml(p.name)}"><sequence format="r1" duration="${time(total)}" tcStart="0s"><spine><gap name="Gap" offset="0s" start="0s" duration="${time(total)}">${body}</gap></spine></sequence></project></event></library></fcpxml>\n`;
}

/** CMX 3600 EDL of the lowest video track that has media. */
export function edl(p: Project): string {
  const all = media(p);
  const track = p.tracks.find((t) => all.some((m) => m.track === t));
  const lines = [`TITLE: ${p.name}`, 'FCM: NON-DROP FRAME', ''];
  let n = 0;
  for (const { clip, asset } of all.filter((m) => m.track === track)) {
    const channel = track!.kind === 'audio' ? 'A' : asset.hasAudio && !clip.muted ? 'B' : 'V';
    const num = String(++n).padStart(3, '0');
    const out = clip.offset + Math.round(clip.duration * clip.speed);
    lines.push(`${num}  AX       ${channel.padEnd(5)} C        ${timecode(clip.offset, p.fps)} ${timecode(out, p.fps)} ${timecode(clip.start, p.fps)} ${timecode(clipEnd(clip), p.fps)}`);
    if (clip.speed !== 1) lines.push(`M2   AX       ${(fpsValue(p.fps) * clip.speed).toFixed(1)}                ${timecode(clip.offset, p.fps)}`);
    lines.push(`* FROM CLIP NAME: ${asset.name}`);
  }
  return `${lines.join('\n')}\n`;
}

/** OpenTimelineIO. */
export function otio(p: Project): string {
  const value = (t: number) => ({ OTIO_SCHEMA: 'RationalTime.1', rate: fpsValue(p.fps), value: toFrame(t, p.fps) });
  const range = (start: number, duration: number) => ({ OTIO_SCHEMA: 'TimeRange.1', start_time: value(start), duration: value(duration) });
  const all = media(p);
  const tracks = p.tracks.filter((t) => t.kind !== 'caption').map((t) => {
    const children: object[] = [];
    let at = 0;
    for (const { clip, asset } of all.filter((m) => m.track === t)) {
      if (clip.start > at) children.push({ OTIO_SCHEMA: 'Gap.1', source_range: range(0, clip.start - at) });
      children.push({
        OTIO_SCHEMA: 'Clip.1', name: asset.name, source_range: range(clip.offset, clip.duration),
        effects: clip.speed === 1 ? [] : [{ OTIO_SCHEMA: 'LinearTimeWarp.1', time_scalar: clip.speed }],
        media_reference: { OTIO_SCHEMA: 'ExternalReference.1', target_url: asset.name, available_range: range(0, asset.duration) },
      });
      at = clipEnd(clip);
    }
    return { OTIO_SCHEMA: 'Track.1', name: t.name, kind: t.kind === 'audio' ? 'Audio' : 'Video', children };
  });
  return JSON.stringify({ OTIO_SCHEMA: 'Timeline.1', name: p.name, tracks: { OTIO_SCHEMA: 'Stack.1', name: 'tracks', children: tracks } }, null, 2);
}

const stamp = (s: number, comma: string) => {
  const ms = Math.round(s * 1000);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)}${comma}${p(ms % 1000, 3)}`;
};

export function captionCues(p: Project): Cue[] {
  return p.tracks.filter((t) => t.kind === 'caption').flatMap((t) => t.clips.map((c) => ({ start: c.start, end: clipEnd(c), text: c.text?.text ?? '' })));
}

export const srt = (cues: Cue[]): string =>
  cues.map((c, i) => `${i + 1}\n${stamp(toSec(c.start), ',')} --> ${stamp(toSec(c.end), ',')}\n${c.text}\n`).join('\n');

export const vtt = (cues: Cue[]): string =>
  `WEBVTT\n\n${cues.map((c) => `${stamp(toSec(c.start), '.')} --> ${stamp(toSec(c.end), '.')}\n${c.text}\n`).join('\n')}`;

/** Reads SRT and WebVTT. */
export function parseCaptions(text: string): Cue[] {
  const cues: Cue[] = [];
  const time = /(?:(\d+):)?(\d{1,2}):(\d{2})[,.](\d{1,3})/;
  const read = (s: string) => {
    const m = time.exec(s);
    return m ? (Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]!.padEnd(3, '0')) / 1000) * TICKS : null;
  };
  for (const block of text.replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = block.split('\n');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) continue;
    const [a, b] = lines[at]!.split('-->');
    const start = read(a!);
    const end = read(b!);
    const body = lines.slice(at + 1).join('\n').replace(/<[^>]*>/g, '').trim();
    if (start !== null && end !== null && end > start && body) cues.push({ start: Math.round(start), end: Math.round(end), text: body });
  }
  return cues;
}
