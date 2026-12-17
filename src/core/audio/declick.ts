/** "Clean vinyl/tape": LvW-DeCrackle as a track effect (clicks, crackle, hiss, rumble out). */
import { createChannel, type DecrackleChannel } from './decrackle/decrackle.js';
import type { Processor, Stereo } from './dsp.ts';

const HOP = 256;
/** Output delay in samples: 10.7 ms at 48 kHz, the shortest that works for any block size. */
export const DECLICK_DELAY = 2 * HOP;
const RING = 4 * HOP;

export class Declick implements Processor {
  private ch: [DecrackleChannel, DecrackleChannel];
  private inq: [Float32Array, Float32Array] = [new Float32Array(HOP), new Float32Array(HOP)];
  private ring: [Float32Array, Float32Array] = [new Float32Array(RING), new Float32Array(RING)];
  /** Samples seen so far; frame t finishes the output for input samples [(t - 1) * HOP, t * HOP). */
  private n = 0;

  constructor(rate: number) {
    this.ch = [createChannel(rate), createChannel(rate)];
  }

  process(block: Stereo): void {
    for (let i = 0; i < block[0].length; i++) {
      const at = this.n % HOP;
      this.inq[0][at] = block[0][i]!;
      this.inq[1][at] = block[1][i]!;
      if (at === HOP - 1) {
        const start = this.n + 1 - 2 * HOP; // first input sample this frame finishes
        for (let c = 0; c < 2; c++) {
          const y = this.ch[c]!.push(this.inq[c]!, false);
          for (let k = 0; k < HOP; k++) this.ring[c]![(((start + k) % RING) + RING) % RING] = y[k]!;
        }
      }
      const out = this.n - DECLICK_DELAY;
      const slot = ((out % RING) + RING) % RING;
      block[0][i] = out < 0 ? 0 : this.ring[0][slot]!;
      block[1][i] = out < 0 ? 0 : this.ring[1][slot]!;
      this.n++;
    }
  }
}
