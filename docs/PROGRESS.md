# Build progress

Approved plan: `~/.claude/plans/create-a-new-project-sparkling-oasis-of-db6a4fc2-bff2-49a9-a54a-ebea00aa0d54.md`.
Steps: 1 core, 2 engine and editor, 3 smart cutting, 4 design, 5 colour and audio, 6 AI and agents, 7 polish and repo files, 8 publish.

## Done

- Step 1: time, project model, edit operations, commands, undo, design catalog, transcript mapping. `npm test` passes.
- Steps 2-6 code: engine, UI (6 workspaces), smart cut, lossless, design, colour, audio, captions worker, window.bumva. Build and typecheck pass; browser smoke test passes (import, play, smart cut, MP4/WebM/WAV export).
- Next: verify lossless + captions, MCP bridge (mcp/server.mjs), e2e tests, repo files, publish.

## Notes

- exFAT drive: `core.fileMode=false`. Preview on port 8720 (not 4173). Bridge on 8721.
- Commands take seconds; the model stores ticks.
