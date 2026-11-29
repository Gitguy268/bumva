// Keep every path the agent names inside the one media folder the user chose.
import { realpathSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';

export function insideRoot(root, path) {
  if (!root) throw new Error('Start the bridge with --media <folder> to read or write files');
  const base = realpathSync(root);
  const target = resolve(base, String(path));
  // Resolve symlinks on whatever already exists, so a link cannot lead outside.
  let real;
  try {
    real = realpathSync(target);
  } catch {
    real = join(realpathSync(dirname(target)), basename(target));
  }
  if (real !== base && !real.startsWith(base + sep)) throw new Error('That path is outside the media folder');
  return real;
}
