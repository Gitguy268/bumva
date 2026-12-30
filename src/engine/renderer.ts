/** Draws one timeline frame. Used by both preview and export, each with its own instance. */
import { VideoSampleSink, type VideoSample } from 'mediabunny';
import { facesAt, type FaceBox } from '../core/faces.ts';
import { resolveColor, sceneAt, type Layer } from '../core/scene.ts';
import { TICKS, sec } from '../core/time.ts';
import type { Project } from '../core/types.ts';
import { Compositor, type DrawLayer } from './compositor.ts';
import { frameImage, getMedia, type Media } from './media.ts';
import { rasterClip } from './raster.ts';

/** Sequential frame access for one clip: cheap forwards, a seek otherwise. */
class Cursor {
  private iterator: AsyncGenerator<VideoSample, void, unknown> | null = null;
  private current: VideoSample | null = null;
  private next: VideoSample | null = null;
  private done = false;
  used = 0;

  constructor(private sink: VideoSampleSink) {}

  async at(time: number): Promise<VideoSample | null> {
    const cur = this.current;
    if (!this.iterator || (cur && time < cur.timestamp - 1e-4) || (cur && time > cur.timestamp + 2)) {
      await this.close();
      this.done = false;
      this.iterator = this.sink.samples(time);
      this.current = (await this.iterator.next()).value ?? null;
    }
    while (!this.done) {
      this.next ??= (await this.iterator!.next()).value ?? null;
      if (!this.next) {
        this.done = true;
        break;
      }
      if (this.next.timestamp > time + 1e-4) break;
      this.current?.close();
      this.current = this.next;
      this.next = null;
    }
    return this.current;
  }

  async close(): Promise<void> {
    this.current?.close();
    this.next?.close();
    this.current = this.next = null;
    await this.iterator?.return().catch(() => {});
    this.iterator = null;
  }
}

export class Renderer {
  readonly compositor: Compositor;
  private cursors = new Map<string, Cursor>();
  private stamp = 0;
  /** Assets that could not be drawn in the last frame. */
  missing = new Set<string>();
  /** Where each clip landed in the last frame (project pixels), bottom to top. */
  boxes = new Map<string, { cx: number; cy: number; width: number; height: number; rotation: number }>();

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas) {
    this.compositor = new Compositor(canvas);
  }

  private async source(media: Media, key: string, time: number) {
    if (media.image) return { image: media.image, width: media.image.width, height: media.image.height, time: 0, cacheKey: `img:${media.id}`, close: () => {} };
    if (!media.video) return null;
    let cursor = this.cursors.get(key);
    if (!cursor) {
      cursor = new Cursor(new VideoSampleSink(media.video));
      this.cursors.set(key, cursor);
    }
    cursor.used = this.stamp;
    const sample = await cursor.at(time);
    return sample ? { ...frameImage(sample), time: sample.timestamp, cacheKey: undefined } : null;
  }

  private async prepare(p: Project, layer: Layer, release: (() => void)[]): Promise<DrawLayer | null> {
    const { clip, transform, anim } = layer;
    let image: TexImageSource;
    let cacheKey: string | undefined;
    let sw: number;
    let sh: number;
    let width: number;
    let height: number;
    let faces: FaceBox[] = [];
    if (clip.type === 'media') {
      const media = clip.assetId ? getMedia(clip.assetId) : undefined;
      if (!media) {
        if (clip.assetId) this.missing.add(clip.assetId);
        return null;
      }
      if (!media.video && !media.image) return null;
      const got = await this.source(media, clip.id, layer.sourceTime / TICKS);
      if (!got) return null;
      release.push(got.close);
      image = got.image;
      cacheKey = got.cacheKey;
      // The time of the frame itself: a slow source still shows an older one.
      if (clip.faceBlur) faces = facesAt(p.assets[clip.assetId!]?.faces, sec(got.time));
      sw = got.width;
      sh = got.height;
      const k = clip.fit === 'cover' ? Math.max(p.width / sw, p.height / sh) : Math.min(p.width / sw, p.height / sh);
      width = clip.fit === 'fill' ? p.width : sw * k;
      height = clip.fit === 'fill' ? p.height : sh * k;
    } else {
      const raster = rasterClip(clip, p, anim.reveal, layer.clipTime, p.captionStyle);
      if (!raster) return null;
      image = raster.canvas;
      cacheKey = raster.key;
      sw = raster.canvas.width;
      sh = raster.canvas.height;
      width = clip.type === 'solid' ? p.width : sw;
      height = clip.type === 'solid' ? p.height : sh;
    }
    const scale = transform.scale * anim.scale;
    const captionY = clip.type === 'caption' ? (p.captionStyle.position - 0.5) * p.height : 0;
    const draw: DrawLayer = {
      source: image, cacheKey, sourceWidth: sw, sourceHeight: sh,
      cx: p.width / 2 + transform.x + anim.dx, cy: p.height / 2 + transform.y + captionY + anim.dy,
      width: width * scale, height: height * scale,
      rotation: ((transform.rotation + anim.rotation) * Math.PI) / 180,
      opacity: Math.max(0, Math.min(1, transform.opacity * anim.opacity)),
      flipH: clip.flipH, flipV: clip.flipV, crop: clip.crop, wipe: anim.wipe,
      color: anim.blur > 0 ? { ...resolveColor(clip, layer.clipTime), blur: anim.blur } : resolveColor(clip, layer.clipTime),
      faces, chroma: clip.chroma, lut: clip.color.lut ? p.luts[clip.color.lut] : undefined,
    };
    this.boxes.set(clip.id, { cx: draw.cx, cy: draw.cy, width: draw.width, height: draw.height, rotation: draw.rotation });
    return draw;
  }

  /** Render the frame at `ticks` into a canvas of the given pixel size. */
  async render(p: Project, ticks: number, width: number, height: number): Promise<void> {
    this.stamp++;
    this.missing.clear();
    this.boxes.clear();
    const release: (() => void)[] = [];
    const items = sceneAt(p, ticks);
    // Decode everything first so the GPU work happens in one go.
    const ready = [];
    for (const item of items) {
      ready.push(item.kind === 'layer'
        ? { item, a: await this.prepare(p, item.layer, release), b: null }
        : { item, a: await this.prepare(p, item.from, release), b: await this.prepare(p, item.to, release) });
    }
    const c = this.compositor;
    c.resize(width, height, p.width, p.height);
    c.begin(p.background);
    for (const { item, a, b } of ready) {
      if (item.kind === 'layer') {
        if (a) c.draw(a, item.layer.clip.blend);
      } else {
        c.transition(a, b, item.type, item.progress, item.to.clip.blend);
      }
    }
    c.present();
    for (const close of release) close();
    for (const [key, cursor] of this.cursors) {
      if (this.stamp - cursor.used > 90) {
        this.cursors.delete(key);
        void cursor.close();
      }
    }
  }

  async dispose(): Promise<void> {
    for (const cursor of this.cursors.values()) await cursor.close();
    this.cursors.clear();
  }
}
