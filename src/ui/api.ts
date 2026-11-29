/**
 * The scripting surface: window.bumva in this page, and the same methods over a
 * local WebSocket for the MCP bridge. Agent access is off until switched on.
 */
import { create } from 'zustand';
import { describeCommands } from '../core/commands/index.ts';
import { projectDuration } from '../core/edit.ts';
import { defaultCutOptions, dbToLevel, type CutOptions } from '../core/smartcut.ts';
import { sec, toSec } from '../core/time.ts';
import type { Project } from '../core/types.ts';
import { exportProject, type ExportOptions } from '../engine/exporter.ts';
import { applyRanges, findQuiet, transcribeAsset } from './actions.ts';
import { commit, exec, get, importFile, player, redo, undo, withJob } from './app.ts';

export const VERSION = '0.1.0';

/** Word timings make the project huge, so agents get them in seconds only on request. */
function summary(p: Project) {
  const s = (t: number) => Math.round(toSec(t) * 1000) / 1000;
  return {
    name: p.name, width: p.width, height: p.height, fps: p.fps.num / p.fps.den, duration: s(projectDuration(p)),
    assets: Object.values(p.assets).map((a) => ({ id: a.id, name: a.name, kind: a.kind, duration: s(a.duration), width: a.width, height: a.height, hasAudio: a.hasAudio, transcribed: Boolean(a.transcript) })),
    tracks: p.tracks.map((t) => ({
      id: t.id, kind: t.kind, name: t.name, muted: t.muted, locked: t.locked,
      clips: t.clips.map((c) => ({
        id: c.id, type: c.type, name: c.name, assetId: c.assetId, start: s(c.start), duration: s(c.duration), offset: s(c.offset), speed: c.speed,
        text: c.text?.text, transition: c.transition?.type, muted: c.muted,
      })),
    })),
    markers: p.markers.map((m) => ({ id: m.id, at: s(m.t), label: m.label })),
  };
}

const toBase64 = (bytes: Uint8Array) => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
};
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

const incoming = new Map<string, { name: string; mime: string; parts: Uint8Array<ArrayBuffer>[] }>();
let lastExport: Blob | null = null;

type Params = Record<string, any>;

export const api = {
  version: VERSION,
  commands: () => describeCommands(),
  /** Run an edit command. Times are in seconds. */
  run: (name: string, params?: unknown) => {
    // Close any half-finished edit in the interface, or its next step would undo this one.
    commit();
    if (name === 'undo') return void undo();
    if (name === 'redo') return void redo();
    return exec(name, params);
  },
  getProject: () => summary(get().project),
  getState: () => ({ time: toSec(get().time), playing: get().playing, selection: get().selection, busy: get().job?.label ?? null, missing: get().missing }),
  getTranscript: (assetId: string) => get().project.assets[assetId]?.transcript?.map((w) => ({ text: w.text, start: toSec(w.start), end: toSec(w.end) })) ?? null,
  seek: (seconds: number) => player.seek(sec(seconds)),
  importFile: async (file: File) => (await importFile(file, file.name)).id,
  smartCut: async (clipId: string, options: Partial<CutOptions> & { thresholdDb?: number } = {}, apply = false, factor?: number) => {
    const { thresholdDb, ...rest } = options;
    const merged = { ...defaultCutOptions(), ...rest, ...(thresholdDb !== undefined && { threshold: dbToLevel(thresholdDb) }) };
    const ranges = await findQuiet(clipId, merged);
    if (apply) applyRanges(ranges, factor);
    return { applied: apply, ranges: ranges.map((r) => ({ start: toSec(r.start), end: toSec(r.end) })) };
  },
  transcribe: async (assetId: string, model = 'onnx-community/whisper-base_timestamped', language = 'english') => {
    let count: number | undefined;
    await withJob('Transcribing', async (report, signal) => {
      count = await transcribeAsset(assetId, model, language, report, signal);
    });
    if (count === undefined) throw new Error('Transcription did not finish. See the message in Bumva.');
    return { words: count };
  },
  export: (options: Partial<ExportOptions> = {}) => exportProject(get().project, { format: 'mp4', quality: 'high', ...options }),

  // Chunked transfer for the bridge.
  importStart: (name: string, mime: string) => {
    const id = crypto.randomUUID();
    incoming.set(id, { name, mime, parts: [] });
    return id;
  },
  importChunk: (id: string, data: string) => void incoming.get(id)?.parts.push(fromBase64(data)),
  importEnd: async (id: string) => {
    const file = incoming.get(id);
    if (!file) throw new Error('Unknown upload');
    incoming.delete(id);
    return (await importFile(new File(file.parts, file.name, { type: file.mime }), file.name)).id;
  },
  exportStart: async (options: Partial<ExportOptions>) => {
    const result = await api.export(options);
    lastExport = result.blob;
    return { name: result.name, size: result.blob.size, details: result.details };
  },
  exportChunk: async (offset: number, length: number) => {
    if (!lastExport) throw new Error('Nothing exported');
    return toBase64(new Uint8Array(await lastExport.slice(offset, offset + length).arrayBuffer()));
  },
};

declare global {
  interface Window {
    bumva: typeof api;
  }
}

/** Methods the bridge may call. */
const REMOTE: Record<string, (p: Params) => unknown> = {
  commands: () => api.commands(),
  run: (p) => api.run(p.name, p.params),
  getProject: () => api.getProject(),
  getState: () => api.getState(),
  getTranscript: (p) => api.getTranscript(p.assetId),
  seek: (p) => api.seek(p.seconds),
  smartCut: (p) => api.smartCut(p.clipId, p.options, p.apply, p.factor),
  transcribe: (p) => api.transcribe(p.assetId, p.model, p.language),
  importStart: (p) => api.importStart(p.name, p.mime),
  importChunk: (p) => api.importChunk(p.id, p.data),
  importEnd: (p) => api.importEnd(p.id),
  exportStart: (p) => api.exportStart(p),
  exportChunk: (p) => api.exportChunk(p.offset, p.length),
};

export const useBridge = create(() => ({ status: 'off' as 'off' | 'connecting' | 'connected' | 'error', detail: '', calls: 0 }));

let socket: WebSocket | null = null;

export function disconnectAgent(): void {
  socket?.close();
  socket = null;
  useBridge.setState({ status: 'off', detail: '' });
}

export function connectAgent(port: number, token: string): void {
  disconnectAgent();
  useBridge.setState({ status: 'connecting', detail: '', calls: 0 });
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  socket = ws;
  ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', token }));
  ws.onmessage = async (event) => {
    const message = JSON.parse(String(event.data)) as { type?: string; id?: number; method?: string; params?: Params };
    if (message.type === 'welcome') {
      useBridge.setState({ status: 'connected', detail: '' });
      return;
    }
    if (message.id === undefined || !message.method) return;
    useBridge.setState({ calls: useBridge.getState().calls + 1 });
    let reply: object;
    try {
      const method = Object.hasOwn(REMOTE, message.method) ? REMOTE[message.method] : undefined;
      if (!method) throw new Error(`Unknown method ${message.method}`);
      reply = { id: message.id, result: (await method(message.params ?? {})) ?? null };
    } catch (error) {
      reply = { id: message.id, error: error instanceof Error ? error.message : String(error) };
    }
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(reply));
  };
  ws.onclose = (event) => {
    if (socket !== ws) return;
    socket = null;
    const failed = useBridge.getState().status === 'connecting';
    useBridge.setState(failed
      ? { status: 'error', detail: event.code === 4001 ? 'Wrong token.' : 'Could not reach the bridge. Is it running, and did you allow localhost access?' }
      : { status: 'off', detail: 'The bridge closed the connection.' });
  };
}

export function installApi(): void {
  window.bumva = api;
}
