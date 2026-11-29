/** Playback. The audio clock is the master; the picture follows it. */
import { Mixer } from '../core/audio/mixer.ts';
import { projectDuration } from '../core/edit.ts';
import { TICKS, frameTicks, toFrame } from '../core/time.ts';
import type { Project } from '../core/types.ts';
import { pcm } from './media.ts';
import { Renderer } from './renderer.ts';

const RATE = 48000;
const BLOCK = 4800;
const AHEAD = 0.4;

export class Player {
  time = 0;
  playing = false;
  loop = false;
  private context: AudioContext | null = null;
  private mixer = new Mixer(pcm, RATE);
  private sources = new Set<AudioBufferSourceNode>();
  private generation = 0;
  private clockStart = 0;
  private tickStart = 0;
  private raf = 0;
  private busy = false;
  private wanted = false;
  private renderer: Renderer | null = null;
  private size = { width: 960, height: 540 };

  constructor(
    private project: () => Project,
    private onTime: (ticks: number, playing: boolean) => void,
    private onFrame: () => void,
    private onError: (message: string) => void,
  ) {}

  attach(canvas: HTMLCanvasElement): void {
    void this.renderer?.dispose();
    this.renderer = new Renderer(canvas);
    void this.refresh();
  }

  setSize(width: number, height: number): void {
    this.size = { width: Math.max(2, Math.round(width)), height: Math.max(2, Math.round(height)) };
    void this.refresh();
  }

  get boxes() {
    return this.renderer?.boxes ?? new Map<string, never>();
  }

  get levels(): Record<string, number> {
    return this.mixer.levels;
  }

  /** Draw the current time. Calls made while drawing collapse into one more pass. */
  async refresh(): Promise<void> {
    if (!this.renderer) return;
    if (this.busy) {
      this.wanted = true;
      return;
    }
    this.busy = true;
    try {
      do {
        this.wanted = false;
        await this.renderer.render(this.project(), this.time, this.size.width, this.size.height);
        this.onFrame();
      } while (this.wanted);
    } catch (error) {
      this.onError(error instanceof Error ? error.message : String(error));
    } finally {
      this.busy = false;
    }
  }

  seek(ticks: number): void {
    const p = this.project();
    this.time = Math.max(0, Math.min(Math.round(ticks), projectDuration(p)));
    if (this.playing) this.start();
    else void this.refresh();
    this.onTime(this.time, this.playing);
  }

  step(frames: number): void {
    const p = this.project();
    this.pause();
    this.seek(Math.round((toFrame(this.time, p.fps) + frames) * frameTicks(p.fps)));
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  play(): void {
    if (this.playing) return;
    const end = projectDuration(this.project());
    if (end <= 0) return;
    if (this.time >= end - frameTicks(this.project().fps)) this.time = 0;
    this.playing = true;
    this.start();
  }

  private stopAudio(): void {
    this.generation++;
    for (const source of this.sources) source.stop();
    this.sources.clear();
    cancelAnimationFrame(this.raf);
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    this.stopAudio();
    this.onTime(this.time, false);
    void this.refresh();
  }

  private start(): void {
    this.stopAudio();
    this.context ??= new AudioContext({ sampleRate: RATE });
    void this.context.resume();
    const context = this.context;
    const generation = this.generation;
    this.mixer = new Mixer(pcm, RATE);
    this.tickStart = this.time;
    this.clockStart = context.currentTime + 0.12;

    let sample = Math.round((this.time / TICKS) * RATE);
    let at = this.clockStart;
    const schedule = async () => {
      while (generation === this.generation) {
        if (at - context.currentTime > AHEAD) {
          await new Promise((done) => setTimeout(done, 40));
          continue;
        }
        const block = await this.mixer.render(this.project(), sample, BLOCK);
        if (generation !== this.generation) return;
        if (at < context.currentTime) {
          // Decoding fell behind: move the clock instead of dropping sound.
          const late = context.currentTime - at + 0.05;
          at += late;
          this.clockStart += late;
        }
        const buffer = context.createBuffer(2, BLOCK, RATE);
        buffer.copyToChannel(block[0] as Float32Array<ArrayBuffer>, 0);
        buffer.copyToChannel(block[1] as Float32Array<ArrayBuffer>, 1);
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        source.onended = () => this.sources.delete(source);
        source.start(at);
        this.sources.add(source);
        at += BLOCK / RATE;
        sample += BLOCK;
      }
    };
    void schedule().catch((error) => this.onError(String(error)));

    const tick = () => {
      if (generation !== this.generation) return;
      const p = this.project();
      const end = projectDuration(p);
      this.time = this.tickStart + Math.round(Math.max(0, context.currentTime - this.clockStart) * TICKS);
      if (this.time >= end) {
        if (this.loop) {
          this.time = 0;
          this.start();
          return;
        }
        this.time = end;
        this.pause();
        return;
      }
      this.onTime(this.time, true);
      void this.refresh();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
    this.onTime(this.time, true);
  }
}
