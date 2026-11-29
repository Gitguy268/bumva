# Build progress

Approved plan: `~/.claude/plans/create-a-new-project-sparkling-oasis-of-db6a4fc2-bff2-49a9-a54a-ebea00aa0d54.md`.
Steps: 1 core, 2 engine and editor, 3 smart cutting, 4 design, 5 colour and audio, 6 AI and agents, 7 polish and repo files, 8 publish.

## Done

- Step 1: time, project model, edit operations, commands, undo, design catalog, transcript mapping. `npm test` passes.
- Steps 2-7: engine, UI (6 workspaces), smart cut, lossless, design, colour, audio, captions, window.bumva, MCP bridge, repo files, README with screenshots. 37 unit + 11 browser tests pass; lossless, captions (macOS `say`), MCP and a 2 min 1080p export checked by hand.
- Step 8 (2026-11-29): public Gitguy268/bumva, Pages https://gitguy268.github.io/bumva/, Vercel https://bumva.vercel.app (CLI deploy of a clean `git archive` build with --archive=tgz; pushes do not refresh it), rolling release `latest` with bumva-web.zip (checked: sha, runs on 127.0.0.1:39507), portfolio card 58 (Editors, docs look reel). Both live sites: import and MP4 export checked. MCP from the Pages URL works in Chromium and Brave once localhost access is allowed, and is refused before.
- Open: 7 Dependabot PRs (CI green) for the user to merge. Not tested: real camera footage, Firefox, Safari, Windows, projects over 2 minutes, importing the XML/EDL/OTIO exports into other editors.

## Notes

- exFAT drive: `core.fileMode=false`. Preview on port 8720 (not 4173). Bridge on 8721. e2e uses 8724.
- Commands take seconds; the model stores ticks.
- `stubs/sharp` replaces sharp (LGPL libvips) with nothing; `.npmrc install-links=true` makes npm copy it.
- `npm run licenses` regenerates public/third-party-licenses.txt after dependency changes.
