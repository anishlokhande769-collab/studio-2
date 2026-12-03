# Studio 2.0 — Project Memory

Capacitor 9 Android app (`com.anish.studio2`) with a vanilla JS web front end. Records a performer's voice over a Tanpura drone and Tabla loops, then polishes and exports the take.

## Architecture & Strict Stem Isolation

- Keep these modules strictly separate: `src/audio/accompaniment-engine.js` (Tanpura/Tabla playback), `src/audio/capture-engine.js` (mic capture), `src/audio/polish-dsp.js` (post-processing), and `src/native/export-bridge.js` (export/native bridge).
- Never bake Tanpura or Tabla audio into the recorded mic buffer. The mic buffer must stay an isolated **48 kHz mono** capture.
- Do not merge modules or let one import the others' internals to shortcut a feature. Pass data through explicit function boundaries.

## Audio & Gain Guardrails

- `capture-engine.js` must keep `echoCancellation`, `noiseSuppression`, and `autoGainControl` all set to `false` in every `getUserMedia` constraint.
- Preserve the **0%–350%** input gain range (`inputGainPct`, clamped 100–350 in `setInputGain`).
- Preserve auto-normalization (`normalizeTakeSamples`) on finalize.
- `android/app/src/main/java/com/anish/studio2/MainActivity.java` must keep the Bluetooth SCO blocking: `setMode(MODE_NORMAL)`, `setVolumeControlStream(STREAM_MUSIC)`, `stopBluetoothSco()`, `setBluetoothScoOn(false)`, and `clearCommunicationDevice()` on API 31+. This keeps headphones in HD A2DP mode while the phone's built-in acoustic mic records.
- Do not reintroduce voice-call audio modes or SCO routing.

## Design System

- Dark stage background: `#0D1117`. Performer accent: `#E5A93C` (amber-gold). Keep both intact in UI changes. `#0D1117` is confirmed in `index.html`'s theme-color; verify `#E5A93C` in the CSS before changing styling.
- All audio assets must stay offline and bundled under `www/assets/samples/` (tabla `.wav`, tanpura `.mp3`). No CDN or remote fetches for samples.
- `www/` is the build output. Edit sources, then rebuild.

## Build & Verification

Before committing or tagging a release, always run, in this order:

1. `node scripts/verify.mjs`
2. `node scripts/verify-devtools.mjs`
3. `npm run sync` (runs `scripts/build-www.mjs` then `npx cap sync android`)

Do not commit or tag if any step fails.

## Conventions

- ES modules throughout (`"type": "module"`).
- Dependencies: `@capacitor/core|filesystem|share`, `lamejs`. Add new dependencies only with a clear reason.

## Skill Selection Rules

- **Baseline (every code change):** follow `karpathy-guidelines` (minimal, surgical edits; no unrequested rewrites) and `verification-before-completion` (run `node scripts/verify.mjs` and `npm run sync` before claiming a change works).
- **New features / multi-file changes:** `writing-plans` then `executing-plans`. Skip for small single-file tweaks.
- **Audio, Bluetooth, or build bugs:** `systematic-debugging` first, to isolate the root cause before editing.
- **UI / CSS / layout changes:** `frontend-design` and `webapp-testing`.
- **Capacitor or Web Audio API lookups:** query the `context7` MCP only when an API signature is unfamiliar.
