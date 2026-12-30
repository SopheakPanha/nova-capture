# Release plan: Orbicap

Target: **Tuesday, February 2, 2027**. The date depends on step 4: if testing finds a bug that
loses recordings, move it.

## 1. Code (done December 27, 2026)

- [x] A full or disconnected drive no longer deletes a recording: it stops, saves and says why
- [x] Warns when the drive has 2 GB left; stops and saves at 500 MB
- [x] Opens and records even when the save folder is missing
- [x] Clear message when recording can't start, instead of getting stuck
- [x] The PC no longer sleeps or turns the screen off while recording
- [x] Webcam off for new users; window fits small laptop screens
- [x] Electron updated for security; the app makes no internet connections
- [x] Store package setup, tile images, privacy policy, license notices, listing text

## 2. Set up (you, by January 3)

- [ ] `npm install`, then `npm run dev`: make a few recordings and check everything still works
- [x] Turn on the Store build: `copy store\store-package.yml .github\workflows\store-package.yml`
- [x] Commit and push to GitHub. Check that the CI run is green
- [x] GitHub › Settings › Pages › Deploy from a branch › `main`, folder `/docs`. The repository must be public
- [ ] Open https://sopheakpanha.github.io/nova-capture/privacy.html and read it. It's your promise to users
- [x] Create a free individual developer account, using a personal Microsoft account: https://learn.microsoft.com/windows/apps/get-started/sign-up
- [x] Reserve the name "Orbicap" ("Nova Capture" was already taken)
- [x] Partner Center › Product management › Product identity: copy the three values into `store/identity.json`

## 3. Private release (January 4 to 8)

- [x] GitHub › Actions › Store package › Run workflow, then download the `.appx`
- [x] Partner Center › new submission: fill it in from `store/LISTING.md`
- [x] **Visibility › Private audience.** Add your own Microsoft account and 3 to 5 testers. Don't choose
      Public yet: after going public once, a private audience isn't possible any more
- [x] Submit (sent December 27, 2026). Review can take up to three business days
- [x] Approved December 27, 2026
- [ ] Version 1.1.1 (export of long videos fixed, camera and microphone access, new editor, tutorial, bug fixes): push, run the Store
      package workflow, new submission with "What's new" from `store/LISTING.md` and the new `2-editor.png`

## 4. Test on real PCs (January 13 to 22)

Install from the Store, not with `npm run dev`. These need real Windows hardware:

- [ ] Installs and opens with Smart App Control on
- [ ] Microphone, webcam and system audio all record, and stay in sync after 10 minutes
- [ ] First start: pressing Allow for the microphone and camera works; with them switched off in Windows
      Settings, Orbicap says so and notices when they are switched on again
- [ ] The floating toolbar does **not** appear in the recording
- [ ] Custom area: records the right part of the screen, with no frame or black picture
- [ ] A real game: note its frame rate with and without Orbicap recording
- [ ] A one-hour recording saves and opens in the Editor, and exports with a few cuts in it
- [ ] Unplug a USB drive while recording to it. Orbicap stays open, and the recording is
      recovered after you plug it back in and restart
- [ ] Windows Settings › Apps › Startup lists Orbicap, off, and turning it on works
- [ ] Two monitors, and a laptop at 125% or 150% scaling
- [ ] Shortcuts work while another app is in front
- [ ] Uninstalling removes the app and leaves the recordings

## 5. Public release (January 25 to February 2)

- [ ] Fix what testing found, raise the version (1.1.2), build and submit again
- [ ] January 25: new submission with Visibility › Public audience, release date February 2
- [ ] February 2: install it from the public Store page yourself

## Every later update

1. Raise `version` in `package.json` (the Store refuses a version it has already seen)
2. After updating packages: `npm run notices`
3. `npm run typecheck`, `npm test`, `npm run test:e2e`
4. Push, run the Store package workflow, submit
