// Collect the licence texts of everything that ships in the built app.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';

const SHIPPED = [
  '@huggingface/jinja', '@huggingface/tokenizers', '@huggingface/transformers', 'immer', 'mediabunny', 'onnxruntime-common', 'onnxruntime-web',
  'react', 'react-dom', 'scheduler', 'zustand',
  '@fontsource/anton', '@fontsource/bebas-neue', '@fontsource/caveat', '@fontsource/inter', '@fontsource/jetbrains-mono', '@fontsource/playfair-display',
];

const parts = ['Third-party software and fonts included in the built Bumva app.\nMediabunny is used unmodified; its source is at https://github.com/Vanilagy/mediabunny\n'];
for (const name of SHIPPED) {
  const dir = `node_modules/${name}`;
  if (!existsSync(dir)) continue;
  const pkg = JSON.parse(readFileSync(`${dir}/package.json`, 'utf8'));
  const file = readdirSync(dir).find((f) => /^licen[cs]e/i.test(f));
  const repo = String(pkg.repository?.url ?? pkg.repository ?? pkg.homepage ?? '').replace(/^git\+/, '');
  const text = file ? readFileSync(`${dir}/${file}`, 'utf8').trim() : `Licensed under ${pkg.license}. See ${repo}`;
  parts.push(`${'='.repeat(78)}\n${name} ${pkg.version} (${pkg.license})\n${repo}\n\n${text}\n`);
}
parts.push(`${'='.repeat(78)}\n${readFileSync('src/ai/YUNET-LICENSE.txt', 'utf8').trim()}\n`);
writeFileSync('public/third-party-licenses.txt', parts.join('\n'));
console.log(`wrote public/third-party-licenses.txt (${parts.length - 1} entries)`);
