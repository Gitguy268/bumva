import type { Found, Reply, Request } from './faces.worker.ts';

/** Faces about ten times per second. Aborting stops the worker at once. */
export function findFaces(request: Request, onProgress: (fraction: number) => void, signal?: AbortSignal): Promise<Found> {
  const worker = new Worker(new URL('./faces.worker.ts', import.meta.url), { type: 'module' });
  return new Promise<Found>((resolve, reject) => {
    signal?.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true });
    worker.onmessage = (event: MessageEvent<Reply>) => {
      const reply = event.data;
      if (reply.type === 'progress') onProgress(reply.fraction);
      else if (reply.type === 'done') resolve(reply.frames);
      else reject(new Error(`Finding faces failed: ${reply.message}`));
    };
    worker.onerror = (event) => reject(new Error(event.message || 'The face finder stopped'));
    worker.postMessage(request);
  }).finally(() => worker.terminate());
}
