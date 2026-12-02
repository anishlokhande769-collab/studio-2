<div align="center">
  <img src="android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png" alt="Studio 2.0 Bansuri Icon" width="108" height="108" />

  <h1>Studio 2.0</h1>
  <p><em>Performer-First Indian Classical Audio Studio for Android &amp; Web</em></p>

  <p>
    <a href="https://github.com/anishlokhande769-collab/studio-2/actions/workflows/build-releases.yml">
      <img src="https://img.shields.io/badge/Build-Passing-2EA043?style=for-the-badge&logo=githubactions&logoColor=white" alt="Build Passing" />
    </a>
    <a href="https://github.com/anishlokhande769-collab/studio-2/releases/latest">
      <img src="https://img.shields.io/github/v/release/anishlokhande769-collab/studio-2?style=for-the-badge&color=E5A93C" alt="Latest Release" />
    </a>
    <a href="https://github.com/anishlokhande769-collab/studio-2/releases/latest">
      <img src="https://img.shields.io/badge/Android_APK_%7C_Web-0D1117?style=for-the-badge&logo=android&logoColor=E5A93C" alt="Android APK | Web" />
    </a>
    <a href="https://studio-2-1iz.pages.dev">
      <img src="https://img.shields.io/badge/Live_Web_App-studio--2--1iz.pages.dev-E5A93C?style=for-the-badge&logo=cloudflarepages&logoColor=1D1100" alt="Live Web App" />
    </a>
  </p>

  <p>
    <a href="https://youtube.com/@anishlokhande11">
      <img src="https://img.shields.io/badge/YouTube-%40anishlokhande11-FF0000?style=for-the-badge&logo=youtube&logoColor=white" alt="YouTube @anishlokhande11" />
    </a>
    <a href="https://instagram.com/anish_flute">
      <img src="https://img.shields.io/badge/Instagram-%40anish__flute-E4405F?style=for-the-badge&logo=instagram&logoColor=white" alt="Instagram @anish_flute" />
    </a>
    <a href="https://github.com/anishlokhande769-collab">
      <img src="https://img.shields.io/badge/Creator-Anish_Lokhande-181717?style=for-the-badge&logo=github&logoColor=E5A93C" alt="Creator Anish Lokhande" />
    </a>
  </p>
</div>

---

**Studio 2.0** is a distraction-free, dark-stage (`#0D1117` / `#E5A93C`) audio workstation built specifically for **Bansuri, classical vocal, sitar, and violin** riyaz and live studio takes. Unlike standard voice recorders that mash drone playback and microphone audio together, Studio 2.0 keeps your **48 kHz mono performance stem strictly isolated** from your Tanpura and Tabla accompaniment—so you can tune pitch, change Taal/BPM, clean room noise, apply acoustic presets, and rebalance stems *after* your take is recorded.

## Core Features

| Feature | Performer Benefit |
| :--- | :--- |
| **Just-Intonation Tanpura** | 12 chromatic `Sa` keys (`C`–`B`), `-50` to `+50` cents fine tuning, selectable `Pa / Ma / Ni / Sa` first string, warm jawari harmonic bloom, and speaker-friendly EQ (`3.4 kHz` `-5.5 dB` shelf + `7.5 kHz` low-pass). |
| **6-Taal Tabla Engine** | `Teentaal`, `Jhaptaal`, `Ektaal`, `Rupak`, `Dadra`, and `Keherwa` synthesized and pitch-synced to `Sa` with Laya (`40–240` BPM) and independent volume control. |
| **Isolated 48 kHz Mic Capture** | Records ONLY your microphone into a clean `48 kHz` mono PCM buffer (`AudioWorklet`) while Tanpura & Tabla play on a separate clock-synced bus—auto-switching between raw capture on headsets (`echoCancellation: false`) and acoustic bleed protection on speakers. |
| **One-Tap Noise Removal & 5 Classical Presets** | Non-destructive `85 Hz` rumble filter + STFT adaptive hiss reduction preserving Bansuri & vocal overtones, paired with `Raw Acoustic`, `Intimate Baithak`, `Concert Hall`, `Crisp Bansuri`, and `Warm Classical Vocal`. |
| **Post-Recording Mix Balance & Trim** | Interactive waveform scrubber, `In / Out` trim handles, live Mic vs. Tanpura/Tabla stem balance, and 100% editable post-take `Sa`, cents, string, Taal, and BPM metadata. |
| **24-bit WAV / 320 kbps MP3 Export** | Offline `48 kHz` stereo master mixdown with native Android save & share (`@capacitor/filesystem` + `@capacitor/share`) and instant browser download on Web. |

## Signal Architecture (Stem Isolation)

```mermaid
flowchart LR
    subgraph Live_Stage["Studio / Record Stage (Clock-Synced)"]
        ACC["accompaniment-engine.js<br/>Just-Intonation Tanpura + 6-Taal Tabla"] --> EQ["Warm Speaker EQ<br/>3.4 kHz -5.5 dB + 7.5 kHz LP"]
        EQ --> SPK["AudioContext Destination<br/>(Headphones / Speaker)"]
        MIC["External Microphone<br/>48 kHz Mono"] --> CAP["capture-engine.js<br/>AudioWorklet Raw Buffer<br/>(No Accompaniment Baked In)"]
        CAP --> TAKE["Isolated Take Object<br/>micSamples + accompanimentMeta"]
    end

    subgraph Post_Stage["Edit & Polish + Master Export"]
        TAKE --> DSP["polish-dsp.js<br/>85 Hz HPF + STFT Hiss Removal<br/>5 Presets + Trim Handles"]
        TAKE --> META["Editable Accompaniment Meta<br/>Sa / Cents / Taal / BPM / Vols"]
        DSP --> MIX["export-bridge.js<br/>OfflineAudioContext 48 kHz Stereo Mixdown"]
        META --> ACC2["Offline Tanpura & Tabla Render"] --> MIX
        MIX --> OUT["24-bit WAV / 320 kbps MP3<br/>Android Share Sheet or Web Download"]
    end
```

## Quick Start & Download

### Android APK
1. Open the [**Latest GitHub Release**](https://github.com/anishlokhande769-collab/studio-2/releases/latest) and download **`Studio-2.0-Android.apk`**.
2. Install on Android (`Android 8.0+`) and grant microphone permission when prompted.
3. For best acoustic fidelity, plug in wired or Bluetooth headphones—`MainActivity` locks Android routing to `AudioManager.STREAM_MUSIC` and `MODE_NORMAL` to prevent low-fi SCO call audio.

### Web App
- Launch directly in any modern desktop or mobile browser at **[https://studio-2-1iz.pages.dev](https://studio-2-1iz.pages.dev)**.

### Run Locally / Build from Source
```bash
npm install
npm run sync          # Builds www/ and syncs Capacitor Android
node scripts/verify.mjs
```

---

<div align="center">
  <h3>Creator &amp; Socials</h3>
  <p>
    <a href="https://youtube.com/@anishlokhande11">YouTube (@anishlokhande11)</a> •
    <a href="https://instagram.com/anish_flute">Instagram (@anish_flute)</a> •
    <a href="https://github.com/anishlokhande769-collab">GitHub (@anishlokhande769-collab)</a>
  </p>
</div>
