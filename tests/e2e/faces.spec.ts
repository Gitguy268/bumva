import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { MEDIA } from './setup.ts';

const W = 640;
const H = 360;

async function exported(page: Page, path: string): Promise<Buffer[]> {
  const base64 = await page.evaluate(async () => {
    const { size } = await window.bumva.exportStart({ format: 'webm' });
    return window.bumva.exportChunk(0, size);
  });
  writeFileSync(path, Buffer.from(base64, 'base64'));
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1e9 });
  return Array.from({ length: raw.length / (W * H) }, (_, i) => raw.subarray(i * W * H, (i + 1) * W * H));
}

/** Mean difference between neighbouring pixels around a point: high for a face, low for flat blocks. */
function detail(frame: Buffer, cx: number, cy: number): number {
  let sum = 0;
  let n = 0;
  for (let y = cy - 45; y < cy + 45; y++) for (let x = Math.max(1, cx - 40); x < Math.min(W, cx + 40); x++, n++) sum += Math.abs(frame[y * W + x]! - frame[y * W + x - 1]!);
  return sum / n;
}

test('blurs a moving face in every exported frame, also after a cut and a speed change', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/');
  await page.getByRole('button', { name: 'media', exact: true }).click();
  await page.locator('.drop-target input').setInputFiles(MEDIA + 'face.webm');
  await expect.poll(() => page.evaluate(() => window.bumva.getProject().assets.length)).toBe(1);
  await page.evaluate(() => {
    window.bumva.run('project.set', { width: 640, height: 360 });
    window.bumva.run('clip.add', { assetId: window.bumva.getProject().assets[0]!.id, start: 0 });
  });
  await page.locator('.lane [data-clip]').first().click();
  await page.getByRole('button', { name: '▸ Faces' }).click();
  await page.getByLabel('Blur faces').click();
  await expect(page.getByLabel('Blur faces')).toBeChecked({ timeout: 60_000 });

  // Keep 0 to 1 s, drop up to 1.5 s, play the rest at double speed: 1 + 1.25 s.
  await page.evaluate(() => {
    window.bumva.run('range.delete', { ranges: [{ start: 1, end: 1.5 }] });
    window.bumva.run('clip.speed', { clipId: window.bumva.getProject().tracks[0]!.clips[1]!.id, speed: 2 });
  });
  const hidden = await exported(page, info.outputPath('hidden.webm'));
  await page.evaluate(() => {
    for (const c of window.bumva.getProject().tracks[0]!.clips) window.bumva.run('clip.set', { clipId: c.id, patch: { faceBlur: false } });
  });
  const plain = await exported(page, info.outputPath('plain.webm'));
  expect(hidden).toHaveLength(plain.length);
  expect(plain.length).toBeGreaterThan(60);

  let faces = 0;
  for (const [i, frame] of plain.entries()) {
    const t = i / 30;
    const source = t < 1 ? t : 1.5 + (t - 1) * 2;
    if (source > 2.9) continue;
    faces++;
    const x = Math.round(160 + source * 100);
    const before = detail(frame, x, 169);
    expect(before, `frame ${i} shows the face`).toBeGreaterThan(3);
    expect(detail(hidden[i]!, x, 169), `frame ${i} is blurred`).toBeLessThan(before / 2);
  }
  expect(faces).toBeGreaterThan(50);
  expect(errors).toEqual([]);

  // A lossless copy would contain the original face.
  await page.evaluate(() => window.bumva.run('clip.set', { clipId: window.bumva.getProject().tracks[0]!.clips[1]!.id, patch: { faceBlur: true } }));
  await page.locator('.lane [data-clip]').first().click();
  await page.getByRole('button', { name: 'Cut', exact: true }).click();
  await page.getByRole('button', { name: 'Save the selected part' }).click();
  await expect(page.getByText(/a lossless cut would show them/)).toBeVisible();
});
