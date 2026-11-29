/** Speech to text in a worker. The audio stays on this machine; only the model is downloaded. */
import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';
// Serve the ONNX runtime from this site instead of a CDN.
import mjsUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';

env.allowLocalModels = false;
const wasm = env.backends.onnx.wasm!;
wasm.wasmPaths = { mjs: new URL(mjsUrl, self.location.href).href, wasm: new URL(wasmUrl, self.location.href).href };
wasm.numThreads = 1;

export interface Request {
  audio: Float32Array;
  model: string;
  language: string;
}

export type Reply =
  | { type: 'progress'; label: string; fraction: number }
  | { type: 'done'; words: { text: string; start: number; end: number }[]; device: string }
  | { type: 'error'; message: string };

const post = (reply: Reply) => self.postMessage(reply);
let loaded: { model: string; run: AutomaticSpeechRecognitionPipeline; device: string } | null = null;

async function load(model: string) {
  if (loaded?.model === model) return loaded;
  const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  const device = gpu && (await gpu.requestAdapter().catch(() => null)) ? 'webgpu' : 'wasm';
  const files = new Map<string, [number, number]>();
  const run = (await pipeline('automatic-speech-recognition', model, {
    device,
    dtype: device === 'webgpu' ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8',
    progress_callback: (p: { status: string; file?: string; loaded?: number; total?: number }) => {
      if (p.status !== 'progress' || !p.file) return;
      files.set(p.file, [p.loaded ?? 0, p.total ?? 0]);
      const [have, all] = [...files.values()].reduce(([a, b], [c, d]) => [a + c, b + d], [0, 0]);
      post({ type: 'progress', label: 'Downloading the speech model (once)', fraction: all ? have / all : 0 });
    },
  })) as AutomaticSpeechRecognitionPipeline;
  loaded = { model, run, device };
  return loaded;
}

/** Cut long audio at quiet spots so no word is split between windows. */
export function windows(audio: Float32Array, rate = 16000): [number, number][] {
  const out: [number, number][] = [];
  let start = 0;
  while (start < audio.length) {
    let end = Math.min(audio.length, start + 28 * rate);
    if (end < audio.length) {
      let quietest = Infinity;
      const step = rate / 20;
      for (let at = start + 20 * rate; at + step <= start + 28 * rate; at += step) {
        let energy = 0;
        for (let i = at; i < at + step; i++) energy += audio[i]! ** 2;
        if (energy < quietest) {
          quietest = energy;
          end = Math.round(at + step / 2);
        }
      }
    }
    out.push([start, end]);
    start = end;
  }
  return out;
}

self.onmessage = async (event: MessageEvent<Request>) => {
  try {
    const { audio, model, language } = event.data;
    post({ type: 'progress', label: 'Loading the speech model', fraction: 0 });
    const { run, device } = await load(model);
    const words: { text: string; start: number; end: number }[] = [];
    const parts = windows(audio);
    for (let i = 0; i < parts.length; i++) {
      post({ type: 'progress', label: `Transcribing (${device === 'webgpu' ? 'GPU' : 'CPU'})`, fraction: i / parts.length });
      const [a, b] = parts[i]!;
      const piece = audio.subarray(a, b);
      // Whisper invents text for silence, so skip windows with nothing in them.
      if (!piece.some((v) => Math.abs(v) > 0.01)) continue;
      const result = (await run(piece, { return_timestamps: 'word', language, task: 'transcribe' })) as { chunks?: { text: string; timestamp: [number, number | null] }[] };
      for (const chunk of result.chunks ?? []) {
        const text = chunk.text.trim();
        if (!text || /^[[(].*[\])]$/.test(text)) continue;
        const start = a / 16000 + chunk.timestamp[0];
        const end = a / 16000 + (chunk.timestamp[1] ?? chunk.timestamp[0] + 0.2);
        words.push({ text, start, end: Math.max(start + 0.02, Math.min(end, b / 16000)) });
      }
    }
    post({ type: 'done', words, device });
  } catch (error) {
    loaded = null;
    post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
