# Contributing

Bug reports with a short description of the file you used (container, codecs, size) are the most useful thing you can send.

## Set up

```sh
npm ci
npm run dev        # http://localhost:8722
```

## Before a pull request

```sh
npm run check      # types
npm test           # unit tests
npm run build
npx playwright install chromium
npm run e2e        # needs ffmpeg and ffprobe
```

## Where things go

| Folder | Holds |
|---|---|
| `src/core` | Pure TypeScript: project model, commands, audio, smart cut, interchange. No DOM. |
| `src/engine` | Decoding, the WebGL2 compositor, playback, export, lossless cutting, storage |
| `src/ai` | The speech worker |
| `src/ui` | React panels |
| `mcp` | The agent bridge |

Every edit goes through a command in `src/core/commands`, so the interface, `window.bumva` and MCP stay in step. Add a test with a new command.

Do not add GPL, LGPL or AGPL code or dependencies. Ideas from such projects are fine when credited in `NOTICE`. Keep pull requests small and focused.
