<h1 align="center">Bumva</h1>

<p align="center">A video and audio editor that runs in your browser. No account, no upload, no watermark.</p>

<p align="center">
  <a href="https://gitguy268.github.io/bumva/">Open Bumva</a> ·
  <a href="https://bumva.vercel.app">Mirror</a> ·
  <a href="#what-it-does">Features</a> ·
  <a href="#install">Install</a> ·
  <a href="#agents-and-scripts">Agents</a> ·
  <a href="#limits">Limits</a>
</p>

<p align="center">
  <a href="https://github.com/Gitguy268/bumva/actions/workflows/ci.yml"><img src="https://github.com/Gitguy268/bumva/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <img src="https://img.shields.io/badge/licence-MIT-blue" alt="MIT licence">
  <img src="https://img.shields.io/badge/runs%20in-Chrome%20%7C%20Edge%20%7C%20Brave-555" alt="Runs in Chrome, Edge and Brave">
</p>

![The Design workspace: media library, preview with a selected title, text settings and a multi-track timeline](docs/images/design.webp)

I wanted the friendly parts of Canva, the colour and sound tools of DaVinci Resolve and the timeline of Premiere in one tab, with the files staying on my own machine. Bumva is that attempt. It is new, and the big desktop editors go much deeper than it does. What it offers instead is below.

| | Bumva |
|---|---|
| Price | Free, MIT licence |
| Account | None |
| Where your footage goes | Nowhere. It is decoded and exported on your computer |
| Watermark | None |
| Install | None for the hosted version |
| Silence cutting, lossless cutting, editing by transcript, agent control | Built in |

## What it does

| Workspace | What you get |
|---|---|
| Design | 12 templates, 12 text styles, 8 shapes, 12 stickers, in, out and loop animations, 17 transitions, synthesised sound effects, one click to 16:9, 9:16, 1:1 or 4:5 |
| Edit | Multi-track timeline with split, trim, ripple, roll, slip, slide, snapping, markers, keyframes, speed from 0.1× to 16× and 300 steps of undo |
| Cut | Find silence or still picture, preview it on the timeline, then cut it or play it faster. Cut and join without re-encoding. Export the timeline to Premiere, Resolve, Final Cut, EDL or OpenTimelineIO |
| Colour | Exposure to tint, lift, gamma and gain wheels, curves, `.cube` LUTs, 8 looks, green screen, blend modes, histogram, waveform and vectorscope |
| Audio | Track mixer, EQ, compressor, limiter, gate, reverb, echo, noise reduction, clean vinyl/tape (LvW-DeCrackle), fades, keyframed volume, loudness measuring and normalising (ITU-R BS.1770) |
| Captions | Speech to text in the browser, word highlighting, cut video by deleting words, remove filler words, SRT and VTT in and out |
| Any | Blur faces: finds the faces in a clip on your computer, follows them and pixelates them in the preview and the export |

Imports MP4, MOV, WebM, MKV, MP3, WAV, OGG, FLAC and common image formats, if your browser can decode the codec inside. Exports MP4 (H.264 and AAC), WebM (VP9 and Opus) or WAV, depending on the encoders your browser has. The export dialog says which before you start.

<details>
<summary>Screenshots</summary>

![The Cut workspace with quiet parts marked red on the timeline](docs/images/smart-cut.webp)

![The Colour workspace with wheels, curves and scopes](docs/images/colour.webp)

![The Captions workspace with a transcript and the current word highlighted](docs/images/captions.webp)

</details>

## Install

You can just use [the hosted version](https://gitguy268.github.io/bumva/) (or [the mirror on Vercel](https://bumva.vercel.app)).

For an offline copy without building anything, download `bumva-web.zip` from the [latest release](https://github.com/Gitguy268/bumva/releases/tag/latest), unzip it and run `start.command`, `start.sh` or `start.bat`. It needs Python 3 and opens http://127.0.0.1:39507/bumva/.

To run it from source you need [Node.js](https://nodejs.org) 22 or newer.

```sh
git clone https://github.com/Gitguy268/bumva.git
cd bumva
```

Then double-click `start.command` (macOS) or `start.bat` (Windows), or run `./start.sh` (Linux). It builds Bumva the first time and opens http://localhost:8720.

Opening `index.html` directly does not work, because browsers block the video decoders and workers on `file://` pages.

## Using it

1. Drop files anywhere on the page, or press "Try a demo project".
2. Click a file to add it to the end of the timeline, or drag it to a track.
3. Change things in the panel on the right. Press `?` for keyboard shortcuts.
4. Press Export.

Your project saves itself in the browser, along with a copy of the media when the browser allows it. Save keeps a `.bumva` file you can move elsewhere; it does not contain the media.

<details>
<summary>Smart cut</summary>

Bumva measures loudness (and, if you ask, picture motion) frame by frame, marks what is above your threshold as worth keeping, drops very short blips and gaps, and adds padding around what is left. The method comes from [auto-editor](https://github.com/WyattBlue/auto-editor). The result is shown in red on the timeline before anything changes, and applying it is one undo step.

Tracks with the ⇄ button on move together. Turn it off for a music bed you do not want chopped.

</details>

<details>
<summary>Lossless cut and join</summary>

This copies the compressed data instead of decoding it, so it is fast and loses nothing. Video can only start on a keyframe, so a start point may move earlier. Bumva shows where it actually cut. Joining needs files with the same codec settings. Titles, effects, colour and speed changes are not included; use Export for those.

</details>

<details>
<summary>Captions</summary>

Speech recognition is OpenAI's Whisper running in a background worker, on the GPU through WebGPU when there is one and on the CPU otherwise. The model is downloaded from Hugging Face the first time and cached by the browser. Your audio is not sent anywhere.

| Model | Download with a GPU | Download without |
|---|---|---|
| tiny | 120 MB | 41 MB |
| base | 206 MB | 77 MB |
| small | 586 MB | 249 MB |

Choose the language before transcribing; it is not detected.

</details>

## Agents and scripts

Every edit is a named command with a schema. In the browser console:

```js
bumva.commands()                                   // what can be done
bumva.getProject()                                 // tracks and clips, times in seconds
bumva.run('clip.split', { at: 2.5 })
const { blob } = await bumva.export({ format: 'mp4' })
```

For an MCP client such as Claude Code:

```sh
npm ci
claude mcp add bumva -- node "$PWD/mcp/server.mjs" --media ~/Videos
node mcp/server.mjs --show-token
```

In Bumva press Agent, paste the token and press Connect. The agent can then read and edit the open project, run smart cut and transcription, import files from the media folder and export into its `exports/` subfolder.

<details>
<summary>What protects the bridge</summary>

| Guard | Detail |
|---|---|
| Off by default | Nothing listens unless your MCP client starts the bridge, and Bumva does not connect until you press Connect |
| Local only | The WebSocket listens on 127.0.0.1 |
| Pairing | A random token stored in `~/.bumva-bridge-token`, readable only by you |
| Origin check | Only the Bumva addresses are accepted. Add others with `--allow-origin` |
| Files | Reads and writes stay inside `--media`, links that lead outside are refused, and nothing is overwritten |

</details>

## Speed

On an Apple M4 with 16 GB, in Chromium: a 2 minute 1080p30 clip with a title exported to H.264 MP4 in 22 seconds, and played back in real time. Your numbers depend on your browser's hardware encoder and on how many layers you stack.

## Limits

- Blur faces can miss a face, mostly small, turned or covered ones. Watch the whole result before you share it. Lossless cut refuses media with blurred faces, and timelines for other editors point to the original file.
- Not here yet: multicam, plugins, motion tracking, stabilisation, background removal, voice isolation, text to speech, real-time collaboration, a stock library, MP3 export, and opening `.prproj` or `.drp` files.
- Made for Chrome, Edge and Brave. Firefox and Safari are not tested and may lack codecs.
- Speeding up a clip changes the pitch of its sound.
- WAV export and very long files use a lot of memory.
- Phones get a stacked layout that is fine for a quick look, not for real editing.

## Tests

| Tested | How |
|---|---|
| Editing operations, undo, project files | Unit tests, including 400 random edits with no overlapping clips |
| Loudness meter | Within 0.2 LU of ffmpeg's `ebur128` on the test signal |
| Export | ffprobe frame counts and pixel colours of the result |
| Lossless cut | Every copied packet identical to the source (H.264 with B-frames, WebM) |
| Colour tools, LUTs, green screen, blending, audio effects | Browser tests reading pixels and levels |
| Captions | By hand, on speech made with the macOS `say` voice |
| MCP bridge | By hand with the MCP SDK client; wrong token, wrong origin and path escapes in unit tests |
| Browsers | Chromium in CI (Linux) and on macOS; Brave 157 and Edge 158 on macOS opened MP4, MOV, MKV, WebM, MP3, FLAC, OGG, WAV and PNG files, ran smart cut and exported MP4 |
| Agent bridge from the hosted site | Chromium and Brave connect once localhost access is allowed, and are refused before |

| Not tested | |
|---|---|
| Camera and phone footage | All test media was generated |
| Long projects | Nothing over 2 minutes |
| Importing the XML, EDL and OTIO files into other editors | Checked for structure only |
| Firefox, Safari, Windows | Never run |

## Development

```sh
npm ci
npm run dev     # http://localhost:8722
npm run check
npm test
npm run e2e     # needs ffmpeg
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the layout of the code and [SECURITY.md](SECURITY.md) for reporting problems.

## Credits and licence

MIT, see [LICENSE](LICENSE). [NOTICE](NOTICE) lists the libraries and the projects that informed this one: [auto-editor](https://github.com/WyattBlue/auto-editor), [FilmCraft](https://github.com/storytold/filmcraft), [LosslessCut](https://github.com/mifi/lossless-cut), [Palmier Pro](https://github.com/palmier-io/palmier-pro) and [Concat](https://github.com/jub0t/Concat). Bumva is not affiliated with any of them, or with Canva, Adobe or Blackmagic Design.
