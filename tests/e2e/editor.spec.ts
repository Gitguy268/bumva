import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, test, type Download, type Page } from '@playwright/test';
import { MEDIA } from './setup.ts';

let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/');
  await page.locator('.topbar').waitFor();
});

test.afterEach(() => expect(errors).toEqual([]));

const project = (page: Page) => page.evaluate(() => window.bumva.getProject());
const clips = async (page: Page, track = 0) => (await project(page)).tracks[track]!.clips.map((c) => [c.start, c.duration]);

async function importFiles(page: Page, ...names: string[]) {
  await page.getByRole('button', { name: 'media', exact: true }).click();
  await page.locator('.drop-target input').setInputFiles(names.map((n) => MEDIA + n));
  await expect.poll(async () => (await project(page)).assets.length).toBe(names.length);
}

async function addClip(page: Page, name: string, start: number) {
  return page.evaluate(([name, start]) => {
    const asset = window.bumva.getProject().assets.find((a) => a.name === name)!;
    return window.bumva.run('clip.add', { assetId: asset.id, start }) as string;
  }, [name, start] as const);
}

async function save(download: Promise<Download>) {
  const d = await download;
  const path = await d.path();
  return { name: d.suggestedFilename(), path };
}

const probe = (path: string) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', path], { encoding: 'utf8' }));

/** Average RGB of one frame of a file. */
const colour = (path: string, seconds: number) => [...execFileSync('ffmpeg', ['-v', 'error', '-ss', String(seconds), '-i', path, '-frames:v', '1', '-vf', 'scale=1:1:flags=area', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])];

test('imports several files at once and restores them after a reload', async ({ page }) => {
  await importFiles(page, 'talk.webm', 'blue.webm', 'red.png');
  await addClip(page, 'talk.webm', 0);
  await expect(page.locator('.saved')).toHaveText('Saved on this computer');
  await page.reload();
  await expect.poll(async () => (await project(page)).assets.length).toBe(3);
  expect(await clips(page)).toEqual([[0, 8]]);
  expect(await page.evaluate(() => window.bumva.getState().missing)).toEqual([]);
});

test('drags, trims, splits and undoes with the mouse and keyboard', async ({ page }) => {
  await importFiles(page, 'talk.webm');
  await addClip(page, 'talk.webm', 0);
  const clip = page.locator('.lane [data-clip]').first();
  const box = (await clip.boundingBox())!;
  const pxPerSecond = box.width / 8;

  await page.mouse.move(box.x + box.width / 2, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + pxPerSecond * 2, box.y + 10, { steps: 8 });
  await page.mouse.up();
  expect((await clips(page))[0]![0]).toBeCloseTo(2, 1);

  await page.keyboard.press('ControlOrMeta+z');
  expect(await clips(page)).toEqual([[0, 8]]);

  // Trim the right edge in by two seconds.
  await page.mouse.move(box.x + box.width - 3, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 3 - pxPerSecond * 2, box.y + 20, { steps: 8 });
  await page.mouse.up();
  expect((await clips(page))[0]![1]).toBeCloseTo(6, 1);

  await page.evaluate(() => window.bumva.seek(3));
  await page.keyboard.press('s');
  expect(await clips(page)).toHaveLength(2);
  await page.getByRole('button', { name: 'Undo' }).click();
  await page.getByRole('button', { name: 'Undo' }).click();
  expect(await clips(page)).toEqual([[0, 8]]);
});

test('moves a title on the picture', async ({ page }) => {
  await page.getByRole('button', { name: 'text', exact: true }).click();
  await page.getByRole('button', { name: 'Clean title' }).click();
  await page.evaluate(() => window.bumva.seek(1.5));
  const screen = (await page.locator('.screen').boundingBox())!;
  const centre = { x: screen.x + screen.width / 2, y: screen.y + screen.height / 2 };
  await page.waitForTimeout(300);
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.down();
  await page.mouse.move(centre.x + 100, centre.y + 60, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('.selection-box')).toBeVisible();
  const stored = await page.evaluate(() => new Promise<{ x: number; y: number }>((resolve) => {
    setTimeout(() => {
      const open = indexedDB.open('bumva');
      open.onsuccess = () => {
        const get = open.result.transaction('state').objectStore('state').get('project');
        get.onsuccess = () => resolve(get.result.tracks.flatMap((t: { clips: unknown[] }) => t.clips)[0].transform);
      };
    }, 900);
  }));
  expect(stored.x).toBeGreaterThan(100);
  expect(stored.y).toBeGreaterThan(50);
});

test('finds silence, previews it and cuts it', async ({ page }) => {
  await importFiles(page, 'talk.webm');
  await addClip(page, 'talk.webm', 0);
  await page.getByRole('button', { name: 'Cut', exact: true }).click();
  await page.getByRole('button', { name: 'Find quiet parts' }).click();
  await expect(page.locator('.cut-preview')).toHaveCount(3);
  await page.getByRole('button', { name: /Apply/ }).click();
  // Two 2 s tones, each with 0.2 s of padding on both sides.
  expect((await project(page)).duration).toBeCloseTo(4.8, 0);
  await page.getByRole('button', { name: 'Undo' }).click();
  expect((await project(page)).duration).toBe(8);
});

test('exports what is on the timeline', async ({ page }) => {
  await importFiles(page, 'red.png', 'blue.webm');
  await page.evaluate(() => window.bumva.run('project.set', { width: 640, height: 360 }));
  await addClip(page, 'red.png', 0);
  await page.evaluate(() => {
    const p = window.bumva.getProject();
    window.bumva.run('clip.set', { clipId: p.tracks[0]!.clips[0]!.id, patch: { fit: 'fill' } });
    window.bumva.run('clip.trim', { clipId: p.tracks[0]!.clips[0]!.id, edge: 'out', to: 2 });
  });
  await addClip(page, 'blue.webm', 2);
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByLabel('Format').selectOption('webm');
  const download = page.waitForEvent('download');
  await page.locator('dialog').getByRole('button', { name: 'Export', exact: true }).click();
  const { name, path } = await save(download);
  expect(name).toMatch(/\.webm$/);
  const info = probe(path);
  const video = info.streams.find((s: { codec_type: string }) => s.codec_type === 'video');
  expect([video.width, video.height]).toEqual([640, 360]);
  expect(Number(video.nb_read_frames)).toBe(180);
  expect(info.streams.some((s: { codec_type: string }) => s.codec_type === 'audio')).toBe(true);
  const red = colour(path, 1);
  const blue = colour(path, 4);
  expect(red[0]).toBeGreaterThan(200);
  expect(red[2]).toBeLessThan(60);
  expect(blue[2]).toBeGreaterThan(200);
  expect(blue[0]).toBeLessThan(60);
});

test('cuts without re-encoding', async ({ page }) => {
  await importFiles(page, 'talk.webm');
  await page.evaluate(() => {
    const asset = window.bumva.getProject().assets[0]!;
    window.bumva.run('clip.add', { assetId: asset.id, start: 0, offset: 2, duration: 3 });
  });
  await page.getByRole('button', { name: 'Cut', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save the selected part' }).click();
  const { path } = await save(download);
  const hashes = (file: string) => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:v', '-c', 'copy', '-f', 'framemd5', '-'], { encoding: 'utf8' })
    .split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').pop()!.trim());
  const copied = hashes(path);
  const source = new Set(hashes(MEDIA + 'talk.webm'));
  expect(copied.length).toBeGreaterThanOrEqual(90);
  expect(copied.filter((h) => !source.has(h))).toEqual([]);
});

test('every template, transition, sticker and look draws without errors', async ({ page }) => {
  await importFiles(page, 'blue.webm');
  const ids = await page.evaluate(async () => {
    const commands = window.bumva.commands();
    const choices = (name: string, key: string) => (commands.find((c) => c.name === name)!.params.properties![key]!.enum as string[]).filter(Boolean);
    const asset = window.bumva.getProject().assets[0]!;
    window.bumva.run('clip.add', { assetId: asset.id, start: 0, duration: 2 });
    const second = window.bumva.run('clip.add', { assetId: asset.id, start: 2, duration: 2 }) as string;
    const frame = () => new Promise((done) => setTimeout(done, 60));
    for (const type of choices('clip.transition', 'type')) {
      window.bumva.run('clip.transition', { clipId: second, type, duration: 1 });
      window.bumva.seek(2.5);
      await frame();
    }
    for (const look of choices('clip.look', 'look')) {
      window.bumva.run('clip.look', { clipId: second, look });
      await frame();
    }
    let at = 4;
    for (const templateId of choices('template.apply', 'templateId')) {
      window.bumva.run('template.apply', { templateId, at });
      window.bumva.seek(at + 1);
      await frame();
      at += 4;
    }
    for (const sticker of choices('clip.add', 'sticker')) window.bumva.run('clip.add', { type: 'sticker', sticker, start: at, duration: 1 });
    for (const shape of choices('clip.add', 'shape')) window.bumva.run('clip.add', { type: 'shape', shape, start: at, duration: 1 });
    window.bumva.seek(at + 0.5);
    for (const preset of ['9:16', '1:1', '4:5', '16:9']) {
      window.bumva.run('project.resize', { preset });
      await frame();
    }
    return window.bumva.getProject().tracks.length;
  });
  expect(ids).toBeGreaterThan(3);
  await expect(page.locator('.toast.error')).toHaveCount(0);
});

test('opens a saved project and hands timelines to other editors', async ({ page }) => {
  await page.getByRole('button', { name: 'media', exact: true }).click();
  await page.getByRole('button', { name: 'Try a demo project' }).click();
  await expect.poll(async () => (await project(page)).markers.length).toBe(1);
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const file = await save(saved);
  const data = JSON.parse(readFileSync(file.path, 'utf8'));
  expect(data.version).toBe(1);

  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await expect.poll(async () => (await project(page)).duration).toBe(0);
  await page.locator('label[title="Open a .bumva project"] input').setInputFiles({ name: 'demo.bumva', mimeType: 'application/json', buffer: readFileSync(file.path) });
  await expect.poll(async () => (await project(page)).duration).toBeGreaterThan(11);

  // Opening over existing work asks first; saying no keeps it.
  await page.evaluate(() => window.bumva.run('project.set', { name: 'Keep me' }));
  page.once('dialog', (d) => void d.dismiss());
  await page.locator('label[title="Open a .bumva project"] input').setInputFiles({ name: 'demo.bumva', mimeType: 'application/json', buffer: readFileSync(file.path) });
  await page.waitForTimeout(500);
  expect((await project(page)).name).toBe('Keep me');

  await page.getByRole('button', { name: 'Export', exact: true }).click();
  for (const name of ['Premiere / Resolve XML', 'Final Cut FCPXML', 'EDL', 'OpenTimelineIO']) {
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name }).click();
    expect((await download).suggestedFilename()).toMatch(/\.(xml|fcpxml|edl|otio)$/);
  }
});

test('fits a phone screen without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.locator('.screen canvas')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeAttached();
});
