#!/usr/bin/env node
// MCP server (stdio) that edits a Bumva project open in your browser.
//   node mcp/server.mjs --show-token
//   node mcp/server.mjs [--media <folder>] [--port 8721] [--allow-origin <url>]
import { constants, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { DEFAULT_ORIGINS, pairingToken, startBridge } from './bridge.mjs';
import { insideRoot } from './files.mjs';

const { values: args } = parseArgs({
  options: {
    media: { type: 'string' },
    port: { type: 'string', default: '8721' },
    'allow-origin': { type: 'string', multiple: true, default: [] },
    'show-token': { type: 'boolean', default: false },
  },
});

const token = pairingToken();
if (args['show-token']) {
  console.log(token);
  process.exit(0);
}

// stdout belongs to MCP, so logs go to stderr.
const log = (text) => console.error(`[bumva] ${text}`);
const bridge = startBridge({ port: Number(args.port), token, origins: [...DEFAULT_ORIGINS, ...args['allow-origin']], log });
const media = args.media;

const MIME = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };
const CHUNK = 1024 * 1024;
const LONG = 60 * 60 * 1000;

const object = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const string = (description) => ({ type: 'string', description });

const TOOLS = [
  ['get_project', 'The project: media, tracks, clips and markers. Times are seconds.', object(), () => bridge.call('getProject')],
  ['get_state', 'Playhead, selection and whether a task is running.', object(), () => bridge.call('getState')],
  ['list_commands', 'Every edit command with its parameter schema.', object(), () => bridge.call('commands')],
  ['run_command', 'Run one edit command (see list_commands), or "undo" / "redo".', object({ name: string('Command name'), params: { type: 'object' } }, ['name']),
    (a) => bridge.call('run', { name: a.name, params: a.params })],
  ['seek', 'Move the playhead.', object({ seconds: { type: 'number' } }, ['seconds']), (a) => bridge.call('seek', a)],
  ['list_media_folder', 'Files in the media folder that can be imported.', object(), () => {
    const root = insideRoot(media, '.');
    return readdirSync(root).filter((name) => MIME[extname(name).toLowerCase()]).map((name) => ({ name, bytes: statSync(join(root, name)).size }));
  }],
  ['import_media', 'Import a file from the media folder into the project.', object({ path: string('Path inside the media folder') }, ['path']), async (a) => {
    const file = insideRoot(media, a.path);
    const mime = MIME[extname(file).toLowerCase()];
    if (!mime) throw new Error('Not a media file');
    if (statSync(file).size > 2 * 1024 ** 3) throw new Error('Files over 2 GB have to be imported in the browser');
    const data = await readFile(file);
    const id = await bridge.call('importStart', { name: basename(file), mime });
    for (let at = 0; at < data.length; at += CHUNK) await bridge.call('importChunk', { id, data: data.subarray(at, at + CHUNK).toString('base64') });
    return { assetId: await bridge.call('importEnd', { id }, LONG) };
  }],
  ['smart_cut', 'Find quiet or still parts of a clip; with apply true, cut them (or speed them up by factor).',
    object({ clipId: string('Clip id'), thresholdDb: { type: 'number' }, method: { type: 'string', enum: ['audio', 'motion', 'either', 'both'] }, marginBefore: { type: 'number' }, marginAfter: { type: 'number' }, apply: { type: 'boolean' }, factor: { type: 'number' } }, ['clipId']),
    ({ clipId, apply, factor, ...options }) => bridge.call('smartCut', { clipId, options, apply, factor }, LONG)],
  ['transcribe', 'Speech to text for a media asset, in the browser. Downloads the model on first use.',
    object({ assetId: string('Asset id'), language: string('e.g. english, dutch'), model: string('Hugging Face model id') }, ['assetId']),
    (a) => bridge.call('transcribe', a, LONG)],
  ['get_transcript', 'Word timings (source seconds) of a transcribed asset.', object({ assetId: string('Asset id') }, ['assetId']), (a) => bridge.call('getTranscript', a)],
  ['export_video', 'Render the timeline and save it under exports/ in the media folder. Never overwrites.',
    object({ fileName: string('Name without extension'), format: { type: 'string', enum: ['mp4', 'webm', 'wav'] }, height: { type: 'integer' }, quality: { type: 'string', enum: ['medium', 'high', 'max'] } }, ['fileName']),
    async ({ fileName, ...options }) => {
      insideRoot(media, '.');
      const folder = insideRoot(media, 'exports');
      if (!existsSync(folder)) mkdirSync(folder);
      const result = await bridge.call('exportStart', options, LONG);
      const name = `${basename(String(fileName)).replace(/[^\p{L}\p{N} ._-]+/gu, '') || 'export'}${extname(result.name)}`;
      const path = insideRoot(media, join('exports', name));
      // 'wx' fails if the file is there, symlinks included.
      const handle = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL);
      try {
        for (let at = 0; at < result.size; at += CHUNK) await handle.write(Buffer.from(await bridge.call('exportChunk', { offset: at, length: CHUNK }), 'base64'));
      } finally {
        await handle.close();
      }
      return { path, bytes: result.size, details: result.details };
    }],
];

const server = new Server({ name: 'bumva', version: '0.1.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS.map(([name, description, inputSchema]) => ({ name, description, inputSchema })) }));
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  const tool = TOOLS.find(([name]) => name === params.name);
  try {
    if (!tool) throw new Error(`Unknown tool ${params.name}`);
    const result = await tool[3](params.arguments ?? {});
    return { content: [{ type: 'text', text: JSON.stringify(result ?? null) }] };
  } catch (error) {
    return { isError: true, content: [{ type: 'text', text: error.message }] };
  }
});

await server.connect(new StdioServerTransport());
log(`waiting for Bumva on ws://127.0.0.1:${args.port}${media ? `, media folder ${media}` : ', no media folder'}`);
process.stdin.on('close', () => process.exit(0));
