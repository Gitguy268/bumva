import { expect, test, type Page } from '@playwright/test';
import { MEDIA } from './setup.ts';

/** RGB of the centre of the preview. */
const pixel = (page: Page) => page.evaluate(async () => {
  await new Promise((done) => setTimeout(done, 250));
  const source = document.querySelector<HTMLCanvasElement>('.screen canvas')!;
  const c = document.createElement('canvas');
  c.width = source.width;
  c.height = source.height;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(source, 0, 0);
  return [...ctx.getImageData(c.width >> 1, c.height >> 1, 1, 1).data].slice(0, 3);
});

const patch = (page: Page, value: object) => page.evaluate((value) => {
  const clip = window.bumva.getProject().tracks[0]!.clips[0]!;
  window.bumva.run('clip.set', { clipId: clip.id, patch: value });
}, value);

const reset = (page: Page) => page.evaluate(() => {
  window.bumva.run('clip.resetColor', { clipId: window.bumva.getProject().tracks[0]!.clips[0]!.id });
});

test('grading, LUTs, keys, keyframes and blend modes change the picture', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await page.getByRole('button', { name: 'media', exact: true }).click();
  await page.locator('.drop-target input').setInputFiles(MEDIA + 'red.png');
  await expect.poll(() => page.evaluate(() => window.bumva.getProject().assets.length)).toBe(1);
  await page.evaluate(() => {
    window.bumva.run('clip.add', { assetId: window.bumva.getProject().assets[0]!.id, start: 0, duration: 4 });
    window.bumva.run('clip.set', { clipId: window.bumva.getProject().tracks[0]!.clips[0]!.id, patch: { fit: 'fill' } });
    window.bumva.seek(1);
  });
  const red = await pixel(page);
  expect(red[0]).toBeGreaterThan(240);

  await patch(page, { color: { saturation: -1 } });
  const gray = await pixel(page);
  expect(Math.abs(gray[0]! - gray[2]!)).toBeLessThan(4);
  await reset(page);

  // A curve that pulls the red channel to zero.
  await patch(page, { color: { curves: { r: [{ x: 0, y: 0 }, { x: 1, y: 0 }] } } });
  expect((await pixel(page))[0]).toBeLessThan(6);
  await reset(page);

  await page.getByRole('button', { name: 'Colour', exact: true }).click();
  await page.locator('[data-clip]').first().click();
  const rows = [0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((r) => `${1 - r} ${1 - g} ${1 - b}`))).join('\n');
  await page.locator('input[accept=".cube"]').setInputFiles({ name: 'invert.cube', mimeType: 'text/plain', buffer: Buffer.from(`LUT_3D_SIZE 2\n${rows}\n`) });
  const cyan = await pixel(page);
  expect(cyan[0]).toBeLessThan(20);
  expect(cyan[1]).toBeGreaterThan(230);
  await expect(page.locator('.scopes canvas')).toHaveCount(3);
  await reset(page);

  // Dragging a wheel towards blue changes the gain.
  const wheel = (await page.getByRole('slider', { name: 'Gain colour wheel' }).boundingBox())!;
  await page.mouse.click(wheel.x + wheel.width * 0.2, wheel.y + wheel.height * 0.8);
  expect((await pixel(page))[0]).toBeLessThan(red[0]!);
  await reset(page);

  await patch(page, { chroma: { color: '#ff0000' } });
  expect((await pixel(page))[0]).toBeLessThan(10);
  await patch(page, { chroma: null });

  await page.evaluate(() => {
    const clipId = window.bumva.getProject().tracks[0]!.clips[0]!.id;
    window.bumva.run('clip.keyframe', { clipId, param: 'opacity', at: 0, value: 0, ease: 'linear' });
    window.bumva.run('clip.keyframe', { clipId, param: 'opacity', at: 2, value: 1 });
    window.bumva.seek(1);
  });
  const half = await pixel(page);
  expect(half[0]).toBeGreaterThan(100);
  expect(half[0]).toBeLessThan(155);

  // A blue layer screened over red gives magenta.
  await page.evaluate(() => {
    window.bumva.seek(3);
    const id = window.bumva.run('clip.add', { type: 'solid', color: '#0000ff', start: 0, duration: 4, trackId: window.bumva.getProject().tracks[1]!.id });
    window.bumva.run('clip.set', { clipId: id as string, patch: { blend: 'screen' } });
  });
  const magenta = await pixel(page);
  expect(magenta[0]).toBeGreaterThan(240);
  expect(magenta[2]).toBeGreaterThan(240);
  expect(errors).toEqual([]);
});

test('effects, noise reduction and loudness normalising work on real audio', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await page.getByRole('button', { name: 'media', exact: true }).click();
  await page.locator('.drop-target input').setInputFiles(MEDIA + 'blue.webm');
  await expect.poll(() => page.evaluate(() => window.bumva.getProject().assets.length)).toBe(1);
  await page.evaluate(() => window.bumva.run('clip.add', { assetId: window.bumva.getProject().assets[0]!.id, start: 0 }));
  await page.getByRole('button', { name: 'Audio', exact: true }).click();
  await page.getByRole('button', { name: 'Normalise to -14 LUFS (online video)' }).click();
  await expect(page.locator('.loudness strong')).toHaveText(/-1(3\.[89]|4\.[012]) LUFS/, { timeout: 30_000 });

  for (const name of ['Equaliser', 'Compressor', 'Limiter', 'Noise gate', 'Reverb', 'Echo']) await page.getByRole('button', { name: `+ ${name}` }).click();
  await page.locator('[data-clip]').first().click();
  const result = await page.evaluate(async () => {
    const clipId = window.bumva.getProject().tracks[0]!.clips[0]!.id;
    window.bumva.run('clip.set', { clipId, patch: { denoise: 0.8, fadeIn: 0.5 } });
    const out = await window.bumva.export({ format: 'wav' });
    const pcm = new Int16Array(await out.blob.slice(44).arrayBuffer());
    let peak = 0;
    for (const v of pcm) peak = Math.max(peak, Math.abs(v));
    return { seconds: pcm.length / 2 / 48000, peak: peak / 32767 };
  });
  expect(result.seconds).toBeCloseTo(4, 2);
  expect(result.peak).toBeGreaterThan(0);
  expect(result.peak).toBeLessThanOrEqual(1);
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.bumva.getState().time)).toBeGreaterThan(1);
  expect(errors).toEqual([]);
});
