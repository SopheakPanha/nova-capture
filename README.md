# Orbicap

A futuristic Windows 11 screen recorder built with **Electron + React + TypeScript**.
Record your full screen, a single window or a custom area, with microphone, system
audio and a webcam overlay — then trim, cut and export in the built-in editor.

*Orbicap was called Nova Capture while it was being built. The repository keeps its old name so
existing links still work.*

![Orbicap Studio: live preview and recording settings](docs/screenshots/record.webp)

![Orbicap Editor: split, delete and move clips on the timeline](docs/screenshots/editor.webp)

---

## 1. Run it on your PC (first time)

You need **Node.js 20 or newer** (the LTS version is ideal).

1. Install Node.js from <https://nodejs.org> (choose **LTS**). Accept the defaults.
2. Unzip this folder somewhere easy, for example `Documents\nova-capture`.
3. Open the folder in **Cursor** (File → Open Folder…).
4. Open Cursor's terminal (**Ctrl + `**) and run:

   ```bash
   npm install
   ```

   This downloads Electron and a bundled copy of ffmpeg (used for saving and exporting).
   It takes a minute or two the first time.

5. Start the app:

   ```bash
   npm run dev
   ```

   Orbicap opens. Edits to files in `src/renderer` reload instantly; edits to
   `src/main` restart the app automatically.

> `npm install` also downloads the Electron and ffmpeg binaries. If that download fails,
> or you see **"Error: Electron uninstall"** when running `npm run dev`, run
> `npm run setup` to fetch them again.

## 2. Build an installer

```bash
npm run build:win
```

The installer appears in `dist\` as **Orbicap Setup 1.1.1.exe**. It isn't
code-signed, so Windows SmartScreen will warn the first time — choose
**More info → Run anyway**. If your PC uses **Smart App Control**, it may block this unsigned
installer completely. The Microsoft Store version doesn't have that problem.

### Microsoft Store package

Fill in `store/identity.json` with the values from Partner Center, then run the **Store package**
workflow on GitHub (Actions › Store package › Run workflow) and download the `.appx`. On a Windows
PC with Developer Mode on, `npm run build:store` makes the same file. The full checklist is in
[store/RELEASE.md](store/RELEASE.md), and the Store text is in [store/LISTING.md](store/LISTING.md).

## 3. Using Orbicap

| Action | How |
| --- | --- |
| Start / stop recording | **New Recording** on Home, the red button in the Studio, or **Ctrl+Shift+R** from anywhere |
| Pause / resume | Toolbar pause button or **Ctrl+Shift+P** |
| Screenshot | Toolbar camera button or **Ctrl+Shift+S** (saved to `Pictures\Orbicap`) |
| Mute mic / toggle webcam | Toolbar buttons, **Ctrl+Shift+M** / **Ctrl+Shift+W** |
| Show / hide the floating toolbar | **Ctrl+Shift+H** |
| Move the webcam overlay | Drag it in the Studio preview; drag the blue dot to resize |
| Change the webcam's frame color | Studio → Webcam → **Frame color** (or Settings → Webcam) |
| Allow the microphone and camera | Asked on the first start; later in Settings → Webcam → **Check access** |
| See the quick tutorial again | Settings → About and Privacy → **Show tutorial**; in the Editor, the **?** button |
| Hide the toolbar while playing a full-screen game | **Ctrl+Shift+H** (lightest for games) |

Only **Ctrl+Shift+R** works all the time. The other shortcuts are active while you record, so they
don't take keys away from other apps.

### Editing

Click a recording once in the Library to open it. A video is a row of clips, like in CapCut.

| Action | How |
| --- | --- |
| Cut out a part | **Split** (**Ctrl+B** or **S**) where it starts and where it ends, click the piece, press **Delete**. The gap closes by itself |
| Trim a clip | Click it and drag its edge. Drag the edge back out to bring back what was trimmed |
| Trim at the playhead | **Q** deletes everything to the left in this clip, **W** everything to the right |
| Change the order | Drag a clip to another place |
| Jump between clips | **↑** / **↓** |
| Zoom the timeline | **Scroll** over it (zooms around the mouse), **+** / **−**, **0** to fit; **Shift+scroll** moves along |
| Move precisely | **←** / **→** one frame, **Shift+←/→** one second, **J** / **L** five seconds back / forward |
| Play / pause | **Space** or **K** |
| See a frame without moving | Hover over the timeline |
| Undo / redo | **Ctrl+Z** / **Ctrl+Y** |

Edits are **saved automatically** as you make them and are still there when you come back —
recordings with saved edits show an **Edited** badge in the Library. The recording file itself is
never changed; only an export applies the edits. **Reset** goes back to the original (and can be undone).

Recordings are saved to `Videos\Orbicap` (changeable in Settings → Output and Storage).
Editor exports go into an `Exports` folder inside it.

Closing the window keeps Orbicap running in the **system tray** (turn this off in
Settings → General). Right-click the tray icon for quick actions or **Quit**. In the tray, the
window is closed completely, so Orbicap uses very little memory until you open it again.

**Your recordings are safe.** Quitting while recording saves the recording first. If the app
crashes, the PC loses power or Windows shuts down mid-recording, the unfinished file is
recovered the next time Orbicap starts and appears in the Library as
"Recovered recording …". When your drive has less than 2 GB free the toolbar warns you, and at
500 MB the recording stops and saves itself. If the save folder isn't available (say, an
unplugged USB drive), recordings go to `Videos\Orbicap` until it's back.

**Your recordings are private.** They stay on your PC. The app makes no internet connections
at all, and a test checks that. See the [privacy policy](docs/privacy.html).

## 4. How it works

```
src/
  main/            Electron main process (Node.js)
    index.ts         App start-up, IPC handlers, export jobs
    windows.ts       Main window, recorder window, floating toolbar, area picker
    recorder.ts      Starts the recorder window when needed and routes commands to it
    capture.ts       Screen/window sources, screenshot, system-audio loopback
    space.ts         Free disk space: when to warn and when to stop
    library.ts       Saving recordings to disk, metadata, thumbnails, rename/delete
    ffmpeg.ts        Remux, probe, thumbnails, waveform peaks, export commands
    protocol.ts      nova-media:// — streams recordings to the <video> player with seeking
    formerName.ts    Carries settings over from the app's old name
    settings.ts      Settings stored in %APPDATA%\Orbicap\settings.json
    tray.ts, shortcuts.ts, log.ts
  preload/         The safe bridge (window.nova) between the UI and the main process
  renderer/src/    The React UI
    screens/         Home, Studio, Library, Editor, Settings
    toolbar/         Floating recording toolbar (its own small window)
    area/            Custom-area picker overlay
    recorder/        The recording engine (runs in its own hidden window)
      host.ts          Entry point of the recorder window (no React, no styles)
      client.ts        How the app and toolbar talk to the recorder
      engine.ts        Starts/stops capture, mixes audio, writes chunks to disk
      compositor.ts    Crops the screen, scales it and draws the webcam overlay
      codecs.ts        Picks the recording format (hardware H.264 first)
  shared/          Types and helpers used by both sides
    edit.ts          The Editor's model: the clips a video is made of
    links.ts         Web addresses of the privacy policy and help pages
store/           Microsoft Store: publisher details, listing text, screenshots, release plan
docs/            The website and privacy policy (GitHub Pages)
```

**Recording pipeline.** The Studio picks a source with Electron's `desktopCapturer`.
The engine captures it with `getDisplayMedia` (plus Windows WASAPI loopback for system
audio), opens the microphone and webcam with `getUserMedia`, and mixes the audio with the
Web Audio API. The compositor reads video frames with `MediaStreamTrackProcessor`,
draws the cropped screen and webcam into an `OffscreenCanvas`, and feeds the result to
`MediaRecorder`. Chunks stream to disk every second, so long recordings never fill up
memory. When you stop, ffmpeg rewrites the file so it has a proper duration and seek index,
and creates a thumbnail.

**Staying out of your game's way.** The engine runs in a small hidden window of its own that
exists only while you record, so the main window can be closed to the tray (freeing its memory)
or slowed down in the background without affecting the recording. By default the recording is
encoded as **H.264 on the graphics card** (NVIDIA, AMD or Intel), so it barely touches the CPU.
When there's no webcam, crop or scaling, captured frames go to the encoder without being copied.
Windows only sends a new screen frame when something changes, so on a still screen the last frame
is repeated to keep a steady frame rate (this also stops recordings being cut short at the start
and end). Decorative animations stop when the window isn't in front, and exports run at low
priority. `npm run perf` measures CPU and memory, idle and while recording.

**The toolbar stays out of your video.** The floating toolbar and area frame use
`setContentProtection`, which Windows 10 (2004+) and 11 exclude from screen capture.

## 5. Settings worth knowing

- **Recording format** — **Automatic** (the default) records H.264 using your graphics card,
  which is the lightest option while gaming, and saves MP4 files. WebM (VP9) is encoded on the
  CPU; choose it only if Automatic gives you trouble. (Settings from older versions that were on
  the old VP9 default move to Automatic once.) You can always export to MP4, MOV, WebM or GIF
  from the Editor.
- **Quality** — Standard / High / Max set the bitrate relative to resolution and frame rate.
- **Remember last-used settings** — when on, the Studio reopens exactly as you left it.
- **Diagnostic logging** — writes `%APPDATA%\Orbicap\logs\orbicap.log`.

## 6. Not built yet

Ideas for the next iteration: click highlighting, drawing/annotations while recording,
zoom-and-pan effects, a light theme, and per-app system audio. Electron captures the
mouse cursor in every recording; hiding it would need a native module.

## 7. Testing

| Command | What it runs | Time |
| --- | --- | --- |
| `npm test` | Unit + integration tests (Vitest) | ~5 s |
| `npm run test:watch` | Same, re-running as you save files | — |
| `npm run test:coverage` | Same, plus a coverage report in `coverage\index.html` | ~6 s |
| `npm run test:e2e` | Builds the app, then drives it with Playwright | ~5 min |
| `npm run perf` | Builds the app, then measures its CPU and memory idle and while recording | ~2 min |

**Unit tests** (`tests/unit`) check the small helper functions: time and size formatting, settings
merging, export commands, the Editor's clips, finding a window again, timeline zoom and frame stepping, shortcut
recording, frame fitting, the recording format choice, and the compositor (steady frame rate on a
still screen, frames passed through without copying).

**Integration tests** (`tests/integration`) use real files and the bundled ffmpeg: saving a
recording, crash recovery, rename/delete, path safety, saved edits, every export format, and
settings loading (including a corrupted `settings.json` and upgrading old settings).

**End-to-end tests** (`tests/e2e`) launch the real app against a throwaway profile, so your own
settings and recordings are never touched. They cover: record → pause → stop → Editor → split,
delete, trim and reorder → play → export → edits still there after leaving, Reset and undo; one click and rename in the Library;
the first start (microphone and camera access, tutorials, webcam frame color); every bug found in version 1.0; quitting mid-recording; a second launch; crash recovery;
a drive filling up, writes failing mid-recording and a missing save folder; no internet requests;
custom area with fake webcam and microphone; the area picker; and the toolbar window size.
While they run, windows will appear and record your screen — leave the PC alone for a minute.

**CI.** `.github/workflows/ci.yml` runs the type check and `npm test` on Windows, and the
end-to-end tests on Linux, for every push and pull request.

**Still check by hand before a release** (these need real Windows hardware):
- System audio is recorded and in sync
- The toolbar does not appear in recordings
- Two monitors at different scaling (100% / 150%), including custom-area accuracy
- Microphone/camera blocked in Windows Privacy settings shows the right message
- Shortcuts work from other apps, and a clash with another app is reported
- A 1-hour recording and a 4K 60 FPS recording (watch for dropped frames)
- Recording a full-screen game: the game's frame rate with and without Orbicap recording
  (run `npm run perf -- --no-scene` while the game runs to see Orbicap's own CPU and memory)
- Sleep and resume during a recording, and a nearly full disk
- Installer: SmartScreen prompt, launch at startup, uninstall

## 8. Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Run the app with hot reload |
| `npm run build` | Type-check and build to `out\` |
| `npm run build:win` | Build a Windows installer to `dist\` |
| `npm run build:store` | Build the Microsoft Store package to `dist\` (Windows only) |
| `npm run notices` | Rewrite the open-source license list after updating packages |
| `npm run typecheck` | Type-check main, renderer and test code |
| `npm test` | Unit + integration tests |
| `npm run test:e2e` | End-to-end tests against the built app |
| `npm run perf` | Measure CPU and memory, idle and while recording |
| `npm run ui` | Open the UI in a normal browser with sample data (no recording) |
