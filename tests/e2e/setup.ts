/** Test media is generated, not committed. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const MEDIA = fileURLToPath(new URL('./.media/', import.meta.url));

export default function setup(): void {
  mkdirSync(MEDIA, { recursive: true });
  const make = (name: string, args: string[]) => {
    if (!existsSync(MEDIA + name)) execFileSync('ffmpeg', ['-v', 'error', '-y', ...args, MEDIA + name]);
  };
  // Tone from 1 to 3 s and 5 to 7 s, silence elsewhere.
  make('talk.webm', [
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=8', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=8',
    '-af', "volume='if(between(t,1,3)+between(t,5,7),1,0)':eval=frame", '-c:v', 'libvpx', '-b:v', '1M', '-g', '30', '-c:a', 'libopus', '-shortest',
  ]);
  make('blue.webm', [
    '-f', 'lavfi', '-i', 'color=c=0x0000ff:size=640x360:rate=30:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=4',
    '-c:v', 'libvpx', '-b:v', '500k', '-g', '30', '-c:a', 'libopus', '-shortest',
  ]);
  // The portrait slides across the frame and is gone from 3 s on.
  make('face.webm', [
    '-f', 'lavfi', '-i', 'color=c=gray:size=640x360:rate=30:duration=4', '-loop', '1', '-i', fileURLToPath(new URL('./astronaut.jpg', import.meta.url)),
    '-filter_complex', "[1]scale=320:320[a];[0][a]overlay=x='100*t':y=20:enable='lt(t,3)':shortest=1", '-c:v', 'libvpx', '-b:v', '3M', '-g', '30',
  ]);
  make('red.png', ['-f', 'lavfi', '-i', 'color=c=red:size=400x400', '-frames:v', '1']);
}
