# Security

Please report problems privately with GitHub's [private vulnerability reporting](https://github.com/Gitguy268/bumva/security/advisories/new) instead of a public issue. I will reply as soon as I can.

## What matters most here

- **Project and media files are untrusted input.** `.bumva` files are rebuilt field by field when opened.
- **The agent bridge** (`mcp/`) listens on 127.0.0.1 only, checks the page's origin and a pairing token, and keeps file access inside the folder given with `--media`. It is off unless you start it and press Connect.
- **Network use.** The app sends nothing about your project anywhere. The only outside requests are speech model downloads from Hugging Face when you transcribe.

Only the latest version on `main` gets fixes.
