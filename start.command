#!/bin/sh
# Build if needed, then serve Bumva on http://localhost:8720 and open it.
cd "$(dirname "$0")" || exit 1
command -v npm >/dev/null 2>&1 || { echo "Install Node.js 22 or newer from https://nodejs.org, then run this again."; read -r _; exit 1; }
[ -d node_modules ] || npm ci || exit 1
# Rebuild after an update, so an old copy is never served.
if [ ! -f dist/index.html ] || [ -n "$(find src public index.html package.json -newer dist/index.html -type f ! -name '._*' ! -path public/third-party-licenses.txt 2>/dev/null)" ]; then
  npm run build || exit 1
fi
(sleep 2; (command -v open >/dev/null 2>&1 && open http://localhost:8720/) || xdg-open http://localhost:8720/) >/dev/null 2>&1 &
exec npm run preview -- --strictPort
