// The half of the bridge that talks to the Bumva page: a WebSocket on 127.0.0.1 that only
// accepts known page origins presenting the pairing token.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { WebSocketServer } from 'ws';

export const DEFAULT_ORIGINS = [
  'http://localhost:8720', 'http://127.0.0.1:8720', 'http://localhost:8722', 'http://127.0.0.1:8722',
  'http://127.0.0.1:39507', // the offline zip from the releases page
  'https://gitguy268.github.io', 'https://bumva.vercel.app',
];

export function pairingToken(file = process.env.BUMVA_TOKEN_FILE || join(homedir(), '.bumva-bridge-token')) {
  if (!existsSync(file)) writeFileSync(file, randomBytes(24).toString('base64url'), { mode: 0o600, flag: 'wx' });
  chmodSync(file, 0o600);
  return readFileSync(file, 'utf8').trim();
}

const same = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

export function startBridge({ port = 8721, token, origins = DEFAULT_ORIGINS, log = () => {} }) {
  let page = null;
  let nextId = 1;
  const waiting = new Map();
  let failure = '';

  const server = new WebSocketServer({
    host: '127.0.0.1',
    port,
    maxPayload: 8 * 1024 * 1024,
    verifyClient: ({ origin }) => origins.includes(origin),
  });
  server.on('error', (error) => {
    failure = error.code === 'EADDRINUSE' ? `Port ${port} is in use. Is another bridge running?` : error.message;
    log(failure);
  });

  server.on('connection', (socket) => {
    let trusted = false;
    const timer = setTimeout(() => socket.close(4001, 'no hello'), 5000);
    socket.on('message', (data) => {
      let message;
      try {
        message = JSON.parse(String(data));
      } catch {
        socket.close(4000, 'bad message');
        return;
      }
      if (!trusted) {
        if (message?.type !== 'hello' || !same(message.token, token)) {
          socket.close(4001, 'wrong token');
          return;
        }
        trusted = true;
        clearTimeout(timer);
        page?.close(4002, 'replaced');
        page = socket;
        socket.send(JSON.stringify({ type: 'welcome' }));
        log('Bumva connected');
        return;
      }
      const pending = waiting.get(message.id);
      if (!pending) return;
      waiting.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) pending.reject(new Error(message.error));
      else pending.resolve(message.result);
    });
    socket.on('close', () => {
      clearTimeout(timer);
      if (page !== socket) return;
      page = null;
      for (const pending of waiting.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error('Bumva disconnected'));
      }
      waiting.clear();
    });
  });

  return {
    get connected() {
      return Boolean(page);
    },
    /** Call a method in the page. Long jobs (export, transcription) get a long timeout. */
    call(method, params = {}, timeoutMs = 60_000) {
      if (failure) return Promise.reject(new Error(failure));
      if (!page) return Promise.reject(new Error('Bumva is not connected. Open it, press Agent, paste the pairing token and press Connect.'));
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiting.delete(id);
          reject(new Error(`${method} timed out`));
        }, timeoutMs);
        waiting.set(id, { resolve, reject, timer });
        page.send(JSON.stringify({ id, method, params }));
      });
    },
    close: () => new Promise((done) => {
      for (const client of server.clients) client.terminate();
      server.close(() => done());
    }),
  };
}
