# Microsoft Store listing

Copy these into Partner Center. Everything here describes what version 1.0.0 really does.

## Properties

| Field | Answer |
| --- | --- |
| Category | Utilities & tools (or Photo & video) |
| Privacy policy URL | https://sopheakpanha.github.io/nova-capture/privacy.html |
| Website | https://sopheakpanha.github.io/nova-capture/ |
| Support contact | https://github.com/SopheakPanha/nova-capture/issues |
| Does the app access, collect or transmit personal information? | **Yes** (it can record the screen, microphone and webcam, and keeps them on the PC) |
| Price | Free |
| System requirements | Windows 10 version 2004 or later, 64-bit; 8 GB memory recommended; microphone and webcam optional |

## Description

Nova Capture records your screen and lets you tidy up the result in the same app.

Record your whole screen, a single window or any area you draw. Add your microphone, the sound your PC is playing and your webcam, then place the webcam anywhere in the picture. When you stop, open the recording in the editor, cut out the parts you don't need and export it.

RECORD
• Full screen, one window or a custom area, up to 4K and 60 FPS
• Microphone, system audio and webcam together, each with its own controls
• A small floating toolbar you can see but your viewers can't
• Pause, mute or take a screenshot from any app with keyboard shortcuts
• Uses your graphics card to encode when it can, to keep games smooth

EDIT
• Drag across the timeline and press Delete to cut a part out
• Trim the start and end, step frame by frame and zoom the timeline
• Edits save by themselves and never change your original recording
• Export to MP4, WebM, MOV or GIF

PRIVATE
• Everything stays on your PC. No account, no ads, no tracking, no uploads
• No watermark and no time limit

RELIABLE
• Stops and saves by itself before your drive fills up
• Recovers unfinished recordings after a crash or power cut

Some apps and videos with copy protection appear black when recorded. Please ask before recording other people.

## Short description

Record your screen, microphone, system audio and webcam, then cut and export. Everything stays on your PC.

## Features (one per line)

- Record the full screen, a window or any area
- Microphone, system audio and webcam together
- Floating toolbar that stays out of your recording
- Timeline editor with cuts, trimming and frame stepping
- Export to MP4, WebM, MOV or GIF
- No account, ads, watermark or time limit

## Search terms (7 at most)

screen recorder, screen capture, record screen, game recorder, webcam recorder, video trimmer, record audio

## Screenshots

Upload `store/screenshots/` in number order. They come from the real app on a test computer. Retaking them on your PC with your own recording is even better: at least 1366 × 768, PNG.

1. Record your screen, a window or an area
2. Cut out what you don't need
3. Find every recording in the Library
4. Start a recording in one click

## Age rating questionnaire

Category: utility. Answer **No** to violence, sexual content, language, drugs, gambling, user-to-user communication, sharing the user's location, and digital purchases. The app shows no content of its own and doesn't connect to the internet.

## Submission options

**Why the app needs `runFullTrust`:**

> Nova Capture is a packaged Win32 desktop app built with Electron. It needs runFullTrust to run as a desktop program, capture the screen and system audio, register global keyboard shortcuts, show a tray icon, and run its bundled video encoder (ffmpeg.exe). It does not ask for administrator rights and installs no drivers or services.

**Notes for certification:**

> No account or internet connection is needed. To test: open the app, click New Recording, wait for the 3-second countdown, then click Stop on the floating toolbar. In the "Recording saved" window click Open in Editor, drag across the timeline, press Delete, then click Export Video. A microphone and webcam are optional. Closing the window keeps the app in the system tray; right-click the tray icon and choose Quit to exit. The app stays offline. Recordings are saved in Videos\Nova Capture.
