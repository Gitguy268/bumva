// Types for decrackle.js, LvW-DeCrackle's self-contained kernel (https://github.com/Gitguy268/lvw-decrackle).
export const DECRACKLE_PROCESSOR: string;
export const DECRACKLE_LATENCY: number;
export interface DecrackleChannel {
  /** Takes 256 samples; returns 256 cleaned samples, 256 behind the input. */
  push(x: Float32Array, bypass: boolean): Float32Array;
}
export function createChannel(sampleRate: number): DecrackleChannel;
export function processChannels(channels: Float32Array[], sampleRate: number): Float32Array[];
