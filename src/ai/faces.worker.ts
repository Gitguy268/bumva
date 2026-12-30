/** Finds the faces in a video or picture with YuNet. The file stays on this machine. */
import { ALL_FORMATS, BlobSource, Input, VideoSampleSink } from 'mediabunny';
import * as ort from 'onnxruntime-web/webgpu';
// The runtime that captions use, served from this site instead of a CDN.
import mjsUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import modelUrl from './face_detection_yunet_2023mar.onnx?url';

export interface Request {
  file: Blob;
  image: boolean;
}

/** Times in seconds; boxes are left, top, width and height as fractions of the picture. */
export type Found = { t: number; boxes: [number, number, number, number][] }[];

export type Reply = { type: 'progress'; fraction: number } | { type: 'done'; frames: Found } | { type: 'error'; message: string };

const post = (reply: Reply) => self.postMessage(reply);

/** Side of the square the model takes. */
const SIZE = 640;
const MIN_SCORE = 0.6;
/** Seconds between the frames that are searched. */
const STEP = 0.1;
/** shortcut: frames are searched at 1920 px at most, so faces under about 1% of the width are missed; raise it if 4K crowds matter. */
const LONGEST = 1920;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
}

/** Raw model outputs to boxes in model pixels, with the arithmetic of OpenCV's FaceDetectorYN. */
function decode(out: ort.InferenceSession.OnnxValueMapType): Box[] {
  const read = (name: string) => (out[name] as ort.Tensor).data as Float32Array;
  const boxes: Box[] = [];
  for (const stride of [8, 16, 32]) {
    const cols = SIZE / stride;
    const cls = read(`cls_${stride}`);
    const obj = read(`obj_${stride}`);
    const box = read(`bbox_${stride}`);
    for (let i = 0; i < cols * cols; i++) {
      const score = Math.sqrt(Math.min(1, Math.max(0, cls[i]!)) * Math.min(1, Math.max(0, obj[i]!)));
      if (score < MIN_SCORE) continue;
      const width = Math.exp(box[i * 4 + 2]!) * stride;
      const height = Math.exp(box[i * 4 + 3]!) * stride;
      boxes.push({ x: ((i % cols) + box[i * 4]!) * stride - width / 2, y: (Math.floor(i / cols) + box[i * 4 + 1]!) * stride - height / 2, width, height, score });
    }
  }
  return dedupe(boxes);
}

/** Keep the surest of every group of boxes that cover the same face. */
function dedupe(boxes: Box[]): Box[] {
  const kept: Box[] = [];
  for (const a of boxes.sort((p, q) => q.score - p.score)) {
    const same = kept.some((b) => {
      const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (w <= 0 || h <= 0) return false;
      const areaA = a.width * a.height;
      const areaB = b.width * b.height;
      return (w * h) / (areaA + areaB - w * h) > 0.3 || (w * h) / Math.min(areaA, areaB) > 0.6;
    });
    if (!same) kept.push(a);
  }
  return kept;
}

/** Evenly spaced starts of tiles that cover `length` with at least a quarter overlap. */
function starts(length: number, tile: number): number[] {
  if (length <= tile) return [0];
  const n = Math.ceil((length - tile) / (tile * 0.75));
  return Array.from({ length: n + 1 }, (_, i) => Math.round((i * (length - tile)) / n));
}

let session: Promise<ort.InferenceSession> | null = null;

function load(): Promise<ort.InferenceSession> {
  ort.env.wasm.wasmPaths = { mjs: new URL(mjsUrl, self.location.href).href, wasm: new URL(wasmUrl, self.location.href).href };
  ort.env.wasm.numThreads = 1;
  session ??= ort.InferenceSession.create(new URL(modelUrl, self.location.href).href, { executionProviders: ['wasm'] });
  return session;
}

const view = new OffscreenCanvas(SIZE, SIZE).getContext('2d', { willReadFrequently: true })!;
view.imageSmoothingQuality = 'high';

/** The model sees 640 px, so larger frames are also searched in overlapping tiles. */
async function search(frame: OffscreenCanvas): Promise<Found[number]['boxes']> {
  const model = await load();
  const { width, height } = frame;
  const longest = Math.max(width, height);
  const areas = [{ x: 0, y: 0, size: longest }];
  if (longest > SIZE * 2) for (const y of starts(height, SIZE * 2)) for (const x of starts(width, SIZE * 2)) areas.push({ x, y, size: SIZE * 2 });
  const found: Box[] = [];
  for (const [n, area] of areas.entries()) {
    const scale = Math.min(1, SIZE / area.size);
    view.fillRect(0, 0, SIZE, SIZE);
    view.drawImage(frame, -area.x * scale, -area.y * scale, width * scale, height * scale);
    const { data } = view.getImageData(0, 0, SIZE, SIZE);
    // Blue, green and red planes, 0 to 255.
    const input = new Float32Array(3 * SIZE * SIZE);
    for (let p = 0; p < SIZE * SIZE; p++) for (let c = 0; c < 3; c++) input[c * SIZE * SIZE + p] = data[p * 4 + 2 - c]!;
    for (const f of decode(await model.run({ input: new ort.Tensor('float32', input, [1, 3, SIZE, SIZE]) }))) {
      const box = { x: f.x / scale + area.x, y: f.y / scale + area.y, width: f.width / scale, height: f.height / scale, score: f.score };
      // A face cut by a tile edge is seen whole in the next tile or in the full frame.
      const cut = n > 0 && ((area.x > 0 && box.x < area.x + 2) || (area.y > 0 && box.y < area.y + 2)
        || (area.x + area.size < width && box.x + box.width > area.x + area.size - 2) || (area.y + area.size < height && box.y + box.height > area.y + area.size - 2));
      if (!cut) found.push(box);
    }
  }
  const round = (v: number) => Math.round(v * 1e4) / 1e4;
  return dedupe(found).map((b) => [round(b.x / width), round(b.y / height), round(b.width / width), round(b.height / height)]);
}

function canvasFor(width: number, height: number) {
  const k = Math.min(1, LONGEST / Math.max(width, height));
  return new OffscreenCanvas(Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k)));
}

async function searchVideo(file: Blob): Promise<Found> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('This media has no picture');
    const duration = await input.computeDuration();
    const canvas = canvasFor(await track.getDisplayWidth(), await track.getDisplayHeight());
    const ctx = canvas.getContext('2d')!;
    const frames: Found = [];
    let last = -Infinity;
    let waiting: number | null = null;
    for await (const sample of new VideoSampleSink(track).samples()) {
      sample.draw(ctx, 0, 0, canvas.width, canvas.height);
      const t = sample.timestamp;
      sample.close();
      waiting = t;
      if (t < last + STEP - 1e-3) continue;
      frames.push({ t, boxes: await search(canvas) });
      last = t;
      waiting = null;
      post({ type: 'progress', fraction: Math.min(1, Math.max(0, t / duration)) });
    }
    // The canvas still holds the very last frame, which may show someone new.
    if (waiting !== null) frames.push({ t: waiting, boxes: await search(canvas) });
    return frames;
  } finally {
    input.dispose();
  }
}

self.onmessage = async (event: MessageEvent<Request>) => {
  try {
    const { file, image } = event.data;
    if (!image) return post({ type: 'done', frames: await searchVideo(file) });
    const bitmap = await createImageBitmap(file);
    const canvas = canvasFor(bitmap.width, bitmap.height);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    post({ type: 'done', frames: [{ t: 0, boxes: await search(canvas) }] });
  } catch (error) {
    session = null;
    post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
