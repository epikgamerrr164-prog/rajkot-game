# Mobile support and validation

Project: `E:\Rajkot`. Pre-change Git checkpoint: `checkpoint-pre-mobile-upgrade` (`b8c4a23`).

## Implemented

- Touch joystick, independent camera-drag pointer, sprint/jump/crouch, vehicle entry/exit, NPC talk and shop actions.
- Automatic walking/driving controls with steering, accelerator, separate brake and reverse, handbrake, horn and camera toggle. Existing vehicle steering/throttle smoothing remains in use.
- Pointer cancellation, focus loss, orientation changes and mode switches clear held touch state. Keyboard/mouse/gamepad input remains separate.
- Landscape-oriented responsive HUD and menus, safe-area padding, portrait notice, touch-sized controls and GPS pinch/pan. Gameplay gestures do not scroll or zoom the browser; menus retain normal scrolling.
- Mobile Low/Medium/High presets, adaptive resolution, 30/60 FPS option, battery saver, density/audio controls and saved touch sensitivity/joystick size/opacity.
- Mobile terrain/PBR downloads at 256 px (Low/Medium) or 512 px (High), generated from the existing textures. Other scene textures are GPU-downsampled. Restart after increasing texture quality to reload higher-resolution sources.
- Mobile streaming retains a 3x3 neighborhood rather than desktop 5x5; startup builds the existing four core chunks. Near chunks use existing LOD1, distant chunks use simplified LOD2. Road/bridge/building coordinates and collision generation are preserved.
- PWA manifest, original 192/512 px app artwork, standalone launch and install UI. iOS receives Share → Add to Home Screen instructions.
- Production-only service worker: small app-shell precache and requested-assets-only runtime cache, capped at 64 MiB / 160 entries with a 12 MiB per-entry limit. No city-wide background download. Save storage is never cleared by the worker.
- Offline indicator, retryable boot failure screen, streamed-request backoff and graphics-context-loss pause/recovery overlay.

### Graphics budgets

| Preset | Pixel ratio cap × adaptive scale | Shadows | Horizon | Traffic / pedestrian base budget |
| --- | --- | --- | --- | --- |
| Mobile Low | 0.85 × 0.55–1.0 | Off | 700 m | 6 / 8 |
| Mobile Medium | 1.0 × 0.55–1.0 | Off | 950 m | 10 / 12 |
| Mobile High | 1.2 × 0.55–1.0 | Up to 1024 | 1200 m | 14 / 18 |

Mobile presets disable MSAA post-processing, bloom, AO and reflections. Density settings further scale base population counts. Three rigged pedestrian animation mixers are budgeted. Battery saver selects the Mobile Low rendering budget and 30 FPS limit without replacing the saved preferred preset.

Existing phone installations with pre-mobile settings migrate the old desktop graphics default to Mobile Low once, preserving audio and key bindings. Desktop installations retain their settings.

## Actual test results

Tests ran against the production build on local Vite preview using **Windows desktop Chrome, CDP touch emulation**, an Android user-agent string, 844×390 landscape / 390×844 portrait CSS viewport and DPR 2. This is not Android Chrome on a physical phone, and is not iOS Safari.

`scripts/mobile-test.js` passed assertions for:

- Mobile detection and Mobile Low default.
- Two simultaneous touch pointers: walking approximately 4.98 m while camera yaw changes.
- Input release; touch vehicle entry and exit.
- Simultaneous steering and accelerator; separate brake, reverse and handbrake inputs.
- Touch map opening and pinch gesture without browser page zoom.
- Touch pause/settings; Medium/High/Low preset changes; sensitivity persistence.
- Portrait orientation notice.
- Forced WebGL context loss and restoration.
- Warmed-cache offline reload, preserving a saved game and settings.
- No uncaught page exceptions. The offline navigation network failure is expected; the service worker serves the cached shell.

Horn/camera buttons were exercised; audio playback quality was not measured acoustically. Jump/crouch were exercised, but a complete animation/physics traversal test was not performed.

Desktop regression smoke checks passed main-menu/free-roam, M/ESC map toggling, missions, character menu, pause submenus and walking after resume (3.53 m / 3.64 m).

Typecheck and production build passed. See [`mobile-test-results.txt`](mobile-test-results.txt), [`desktop-test-results.txt`](desktop-test-results.txt) and the `screenshots/` directory.

### Measurements, not hardware promises

Final mobile-emulation run:

- Menu ready when sampled at **17.9 seconds** after navigation; this includes harness polling/settling and is not an exact load-time benchmark.
- Reported resource encoded-body sizes: **25.4 MB** on local uncompressed preview (earlier full-resolution-texture run: 37.1 MB).
- JavaScript heap snapshots reported approximately **189 MB at boot**, **265 MB after the interaction/context-recovery sequence**. These are JS heap readings, not total process/GPU memory or a proven leak measurement.
- Final sampled view: **29 FPS**, **191 draw calls**, **142,041 triangles**, nine built chunks, render scale **0.55**, effective pixel ratio **0.4675**. This trades visible sharpness for speed and is a short sampled view, not a sustained city-wide benchmark.
- WebGL 2 successfully initialized and restored in the test browser.

## Device and deployment limitations

- **No physical Redmi Note 12 5G, Android Chrome device, iPhone or iOS Safari session was available. Stable 30 FPS and real-device compatibility remain unverified.**
- iOS installation, audio interruption recovery, OS gesture areas and memory-pressure termination require real-device testing. Safari can evict cached assets; offline availability is best effort.
- First launch still downloads the shared character/fleet assets and the lightweight full-city GPS dataset; it does not download all city 3D chunks. Vehicle GLB download sizes have not been reduced by GPU texture resizing.
- Chunk construction remains synchronous one-chunk-per-frame work and may cause traversal hitches. No sustained thermal/battery or peak GPU memory benchmark has been performed.
- Offline startup requires a completed shell install and previously cached essential assets. The automated test warms a navigation under the active worker before disconnecting. Unvisited/evicted regions still need internet.
- Mobile LOD intentionally suppresses small decorative details; infrastructure geometry and navigation data are not deleted.
- App installation depends on browser eligibility/UI; Chrome's install prompt was offered, but an actual OS home-screen install was not performed.
- Changes are built locally. `https://rajkot-ten.vercel.app/` was inspected and still served its earlier desktop build during this task. **No production deployment was performed.**

## Reproduce

```powershell
npm run typecheck
npm run build
npm run preview -- --host 127.0.0.1 --port 5183 --strictPort
# In another terminal:
node scripts/mobile-browser.mjs http://127.0.0.1:5183/ 45000 docs/mobile/screenshots scripts/mobile-test.js
node scripts/mobile-browser.mjs http://127.0.0.1:5183/ 45000 "$env:TEMP/rajkot-migration" scripts/mobile-migration-test.js
```

The CDP harness requires Chrome at the standard Windows installation path, uses port 9334 and a disposable dedicated profile. Run its jobs sequentially. The existing desktop harness uses port 9333.

Regenerate checked-in mobile textures and the original app icon using `scripts/generate-mobile-textures.ps1` and `scripts/generate-app-icons.ps1`. Texture derivatives retain the provenance/licensing of the existing PBR assets; the icon was drawn specifically for this project.

When deploying, use the existing Vercel build (`npm run build`, output `dist`). The configuration excludes the worker, manifest, models, textures and icons from SPA rewrites. Bump `VERSION` in `public/sw.js` when non-hashed runtime assets change. An existing worker waits for old game tabs to close before activating an update.

### Real-device acceptance session

On Redmi Note 12 5G and an iPhone/Safari device, test a cold start, 15-minute mixed walking/driving route through a dense residential block and airport, simultaneous touch inputs, portrait rotation, app background/resume, GPS gestures, install/standalone launch and warmed offline reload. Record device/OS/browser versions, median and low-percentile FPS, loading time, process/GPU memory where available, temperature and battery use before declaring the 30 FPS target achieved.
