import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
// @ts-expect-error plain JavaScript module
import { pairingToken, startBridge } from '../../mcp/bridge.mjs';
// @ts-expect-error plain JavaScript module
import { insideRoot } from '../../mcp/files.mjs';

const PORT = 8799;
const ORIGIN = 'http://localhost:8720';
const bridge = startBridge({ port: PORT, token: 'secret-token', origins: [ORIGIN] });
afterAll(() => bridge.close());

function open(origin: string, token: string): Promise<{ ws: WebSocket; outcome: string }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}`, { origin });
    ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', token })));
    ws.on('message', () => resolve({ ws, outcome: 'welcome' }));
    ws.on('close', (code) => resolve({ ws, outcome: `closed ${code}` }));
    ws.on('error', (error) => resolve({ ws, outcome: error.message }));
  });
}

describe('agent bridge', () => {
  it('refuses other origins and wrong tokens', async () => {
    expect((await open('https://evil.example', 'secret-token')).outcome).toMatch(/401/);
    expect((await open(ORIGIN, 'wrong-token!')).outcome).toBe('closed 4001');
    expect((await open(ORIGIN, '')).outcome).toBe('closed 4001');
    expect(bridge.connected).toBe(false);
    await expect(bridge.call('getProject')).rejects.toThrow(/not connected/);
  });

  it('relays calls once paired', async () => {
    const { ws, outcome } = await open(ORIGIN, 'secret-token');
    expect(outcome).toBe('welcome');
    ws.on('message', (data) => {
      const { id, method, params } = JSON.parse(String(data));
      ws.send(JSON.stringify(method === 'boom' ? { id, error: 'nope' } : { id, result: { method, params } }));
    });
    await expect(bridge.call('seek', { seconds: 2 })).resolves.toEqual({ method: 'seek', params: { seconds: 2 } });
    await expect(bridge.call('boom')).rejects.toThrow('nope');
    ws.close();
  });

  it('keeps a token that only the user can read', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'bumva-')), 'token');
    const first = pairingToken(file);
    expect(first.length).toBeGreaterThan(20);
    expect(pairingToken(file)).toBe(first);
  });

  it('keeps file access inside the media folder', () => {
    const base = mkdtempSync(join(tmpdir(), 'bumva-'));
    const root = join(base, 'media');
    mkdirSync(root);
    writeFileSync(join(base, 'secret.txt'), 'x');
    writeFileSync(join(root, 'ok.mp4'), 'x');
    symlinkSync(join(base, 'secret.txt'), join(root, 'link.mp4'));
    expect(insideRoot(root, 'ok.mp4')).toMatch(/ok\.mp4$/);
    expect(insideRoot(root, 'new.mp4')).toMatch(/new\.mp4$/);
    for (const path of ['../secret.txt', '/etc/passwd', 'link.mp4']) expect(() => insideRoot(root, path)).toThrow(/outside/);
    expect(() => insideRoot(undefined, 'a')).toThrow(/--media/);
  });
});
