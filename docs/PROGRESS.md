# Build progress

Approved plan: `~/.claude/plans/create-a-new-project-sparkling-oasis-of-db6a4fc2-bff2-49a9-a54a-ebea00aa0d54.md`.
Steps: 1 core, 2 engine and editor, 3 smart cutting, 4 design, 5 colour and audio, 6 AI and agents, 7 polish and repo files, 8 publish.

## Done

- Step 1: time, project model, edit operations, commands, undo, design catalog, transcript mapping. `npm test` passes.
- Steps 2-7: engine, UI (6 workspaces), smart cut, lossless, design, colour, audio, captions, window.bumva, MCP bridge, repo files, README with screenshots. 37 unit + 11 browser tests pass; lossless, captions (macOS `say`), MCP and a 2 min 1080p export checked by hand.
- Next: step 8 publish (GitHub, Pages, Vercel, rolling release, portfolio card), then MCP from the Pages URL in Brave.

## Notes

- exFAT drive: `core.fileMode=false`. Preview on port 8720 (not 4173). Bridge on 8721. e2e uses 8724.
- Commands take seconds; the model stores ticks.
- `stubs/sharp` replaces sharp (LGPL libvips) with nothing; `.npmrc install-links=true` makes npm copy it.
- `npm run licenses` regenerates public/third-party-licenses.txt after dependency changes.
