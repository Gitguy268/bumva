import type { Reply, Request } from './captions.worker.ts';

let worker: Worker | null = null;
let busy = false;

/** Words with times in seconds. One transcription at a time. */
export function transcribe(
  request: Request,
  onProgress: (label: string, fraction: number) => void,
  signal?: AbortSignal,
): Promise<{ text: string; start: number; end: number }[]> {
  if (busy) return Promise.reject(new Error('A transcription is already running'));
  busy = true;
  worker ??= new Worker(new URL('./captions.worker.ts', import.meta.url), { type: 'module' });
  const current = worker;
  return new Promise<{ text: string; start: number; end: number }[]>((resolve, reject) => {
    const stop = (error: Error) => {
      current.terminate();
      worker = null;
      reject(error);
    };
    signal?.addEventListener('abort', () => stop(new DOMException('Cancelled', 'AbortError')), { once: true });
    current.onmessage = (event: MessageEvent<Reply>) => {
      const reply = event.data;
      if (reply.type === 'progress') onProgress(reply.label, reply.fraction);
      else if (reply.type === 'done') resolve(reply.words);
      else stop(new Error(`Speech recognition failed: ${reply.message}`));
    };
    current.onerror = (event) => stop(new Error(event.message || 'The speech worker stopped'));
    current.postMessage(request, [request.audio.buffer]);
  }).finally(() => {
    busy = false;
  });
}
