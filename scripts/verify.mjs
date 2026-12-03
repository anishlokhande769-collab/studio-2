import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import { AccompanimentEngine, getSaFrequency, TAAL_PATTERNS, FIRST_STRING_RATIOS, SAMPLE_MANIFEST, scheduleCueEnvelope } from '../src/audio/accompaniment-engine.js';
import {
  CaptureEngine,
  normalizeTakeSamples,
  pickInputDevice,
  classifyOutputRoute,
  OUTPUT_ROUTE_SPEAKER,
  OUTPUT_ROUTE_WIRED,
  OUTPUT_ROUTE_BLUETOOTH,
} from '../src/audio/capture-engine.js';
import {
  processNoiseRemoval,
  STUDIO_PRESETS,
  computeWaveformPeaks,
  computeSampleOffset,
  buildAlignedMicSlice,
} from '../src/audio/polish-dsp.js';
import { encodeWav24, EXPORT_CHUNK_BYTES } from '../src/native/export-bridge.js';
import { LUT_PRESETS, parseCubeLut } from '../src/video/lut-engine.js';
import { VIDEO_BITS_PER_SECOND } from '../src/video/video-recorder.js';

const root = process.cwd();

// 1. JS syntax check across all modules
const jsFiles = [
  'src/app.js',
  'src/audio/accompaniment-engine.js',
  'src/audio/capture-engine.js',
  'src/audio/polish-dsp.js',
  'src/native/export-bridge.js',
  'src/video/lut-engine.js',
  'src/video/video-recorder.js',
  'scripts/build-www.mjs',
];
for (const file of jsFiles) {
  execFileSync(process.execPath, ['--check', path.join(root, file)], { stdio: 'pipe' });
}
console.log(`Syntax OK (${jsFiles.length} files).`);

// 2. DOM ID parity between index.html and src/app.js
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(root, 'src/app.js'), 'utf8');

const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
const jsIds = [...new Set([...appJs.matchAll(/(?:\$\(|getElementById\()['"]([^'"]+)['"]\)/g)].map((m) => m[1]))];
const missingIds = jsIds.filter((id) => !htmlIds.has(id));
assert.equal(missingIds.length, 0, `Missing DOM IDs in index.html: ${missingIds.join(', ')}`);
assert.ok(!html.includes('fonts.googleapis.com'), 'index.html must not depend on external Google Fonts CDN');
assert.ok(!html.includes('material-symbols-outlined'), 'index.html must not use external Material Symbols font ligatures');
assert.ok(html.includes('class="studio-icon'), 'index.html must render inline SVG studio-icon graphics');
console.log(`DOM ID & offline SVG parity OK (${jsIds.length} JS IDs matched in index.html).`);

// 3. Accompaniment & DSP unit self-checks
assert.ok(Math.abs(getSaFrequency('A', 0) - 440) < 0.01, 'A4 must equal 440 Hz');
assert.ok(getSaFrequency('C#', 50) > getSaFrequency('C#', 0), '+50 cents must raise pitch');
assert.ok(getSaFrequency('C#', -50) < getSaFrequency('C#', 0), '-50 cents must lower pitch');
assert.deepEqual(Object.keys(FIRST_STRING_RATIOS), ['Pa', 'Ma', 'Ni', 'Sa']);
assert.deepEqual(Object.keys(TAAL_PATTERNS), ['Teentaal', 'Jhaptaal', 'Ektaal', 'Rupak', 'Dadra', 'Keherwa']);
assert.equal(STUDIO_PRESETS.length, 5);

// Verify all 28 real Studio v1 samples (12 Tanpura MP3s + 10 Tabla WAVs + 6 Taal loop MP3s) & manifest.json
assert.ok(!fs.existsSync(path.join(root, 'scripts/generate-samples.mjs')), 'Synthetic sample generator must be removed');
const sampleEntries = Object.entries(SAMPLE_MANIFEST);
assert.equal(sampleEntries.length, 28, 'Expected 28 real Tanpura, Tabla stroke & loop samples');
for (const [, relPath] of sampleEntries) {
  const full = path.join(root, relPath);
  assert.ok(fs.existsSync(full), `Missing sample file: ${relPath}`);
  assert.ok(fs.statSync(full).size > 2000, `Sample file unexpectedly small: ${relPath}`);
}
const manifestPath = path.join(root, 'assets/samples/tabla-loops/manifest.json');
assert.ok(fs.existsSync(manifestPath), 'Missing tabla-loops/manifest.json');
const manifestJson = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
for (const taal of ['teentaal', 'jhaptaal', 'ektaal', 'rupak', 'dadra', 'keherwa']) {
  assert.ok(manifestJson[taal]?.file, `Missing manifest entry for ${taal}`);
}
console.log(`Offline real Studio v1 sample pack OK (${sampleEntries.length} audio files + manifest.json).`);

// Synthetic 440 Hz tone + quiet hiss tail noise-reduction check
const sr = 48000;
const len = sr; // 1 sec
const sig = new Float32Array(len);
for (let i = 0; i < len; i += 1) {
  const hiss = Math.sin(i * 1.73) * 0.015 + Math.cos(i * 2.91) * 0.015;
  const tone = i < sr * 0.6 ? Math.sin((2 * Math.PI * 440 * i) / sr) * 0.4 : 0;
  sig[i] = tone + hiss;
}
const cleaned = processNoiseRemoval(sig, sr);
assert.equal(cleaned.length, sig.length);

const rms = (arr, start, end) => {
  let sum = 0;
  for (let i = start; i < end; i += 1) sum += arr[i] * arr[i];
  return Math.sqrt(sum / (end - start));
};
const origNoiseRms = rms(sig, Math.floor(sr * 0.65), sr);
const cleanNoiseRms = rms(cleaned, Math.floor(sr * 0.65), sr);
const cleanToneRms = rms(cleaned, Math.floor(sr * 0.1), Math.floor(sr * 0.5));
assert.ok(cleanNoiseRms < origNoiseRms * 0.5, `Noise should drop >50% (was ${origNoiseRms}, now ${cleanNoiseRms})`);
assert.ok(cleanToneRms > 0.2, `Tone should be preserved (got ${cleanToneRms})`);

const peaks = computeWaveformPeaks(cleaned, 35);
assert.equal(peaks.length, 35);

// 24-bit WAV header check
const mockBuf = {
  numberOfChannels: 2,
  sampleRate: 48000,
  length: 480,
  getChannelData: () => new Float32Array(480).fill(0.25),
};
const wavBlob = encodeWav24(mockBuf);
assert.equal(wavBlob.size, 44 + 480 * 2 * 3, '24-bit stereo WAV size mismatch');
const hdr = new DataView(await wavBlob.arrayBuffer());
assert.equal(hdr.getUint32(24, true), 48000);
assert.equal(hdr.getUint16(34, true), 24);

// Capture constraints & Built-in Phone Mic pinning assertions
const cap = new CaptureEngine(null);
for (const mode of ['headphones', 'speaker']) {
  cap.outputMode = mode;
  const c = (await cap.getAudioConstraints()).audio;
  assert.equal(c.echoCancellation, false, `${mode}: echoCancellation must stay false`);
  assert.equal(c.noiseSuppression, false, `${mode}: noiseSuppression must stay false`);
  assert.equal(c.autoGainControl, false, `${mode}: autoGainControl must stay false`);
}

const mockDevices = [
  { kind: 'audioinput', deviceId: 'bt-sco', label: 'Bluetooth Hands-Free Audio (SCO)' },
  { kind: 'audioinput', deviceId: 'wired-hs', label: 'Headset Microphone' },
  { kind: 'audioinput', deviceId: 'phone-mic', label: 'Built-in Bottom Microphone' },
];
assert.equal(pickInputDevice(mockDevices, 'phone')?.deviceId, 'phone-mic', 'Must pin built-in mic by default');
assert.equal(pickInputDevice(mockDevices, 'headset')?.deviceId, 'bt-sco', 'Headset preference picks external mic');

const softTake = new Float32Array(4800);
for (let i = 0; i < softTake.length; i += 1) {
  softTake[i] = Math.sin((2 * Math.PI * 440 * i) / 48000) * 0.1;
}
const normSoft = normalizeTakeSamples(softTake);
let peakSoft = 0;
for (let i = 0; i < normSoft.length; i += 1) {
  if (Math.abs(normSoft[i]) > peakSoft) peakSoft = Math.abs(normSoft[i]);
}
assert.ok(peakSoft >= 0.5 && peakSoft <= 0.96, `Normalized peak should hit target range (got ${peakSoft})`);

const quietNoise = new Float32Array(1000).fill(0.001);
const normQuiet = normalizeTakeSamples(quietNoise);
assert.ok(Math.abs(normQuiet[0]) <= 0.0081, `Auto-boost must cap at +18 dB (got ${normQuiet[0]})`);

// 3-state Output Route classification assertions
assert.equal(classifyOutputRoute([]), OUTPUT_ROUTE_SPEAKER);
assert.equal(classifyOutputRoute([{ kind: 'audiooutput', label: '' }]), OUTPUT_ROUTE_SPEAKER);
assert.equal(classifyOutputRoute([{ kind: 'audiooutput', label: 'USB-C Wired Headset' }]), OUTPUT_ROUTE_WIRED);
assert.equal(
  classifyOutputRoute([
    { kind: 'audiooutput', label: 'Headset Earphone' },
    { kind: 'audiooutput', label: 'Sony WH-1000XM5 Bluetooth A2DP' },
  ]),
  OUTPUT_ROUTE_BLUETOOTH
);

// Metronome speaker-safe zero-bleed state assertions
const metroAcc = new AccompanimentEngine({ metroOn: true, metroBpm: 120, metroBeatsPerBar: 5, metroVol: 140 });
assert.equal(metroAcc.params.metroOn, true);
assert.equal(metroAcc.params.metroBeatsPerBar, 5);
metroAcc.setMetronomeSpeakerSafe(true);
assert.equal(metroAcc.metroSpeakerSafe, true);
metroAcc.setMetronomeSpeakerSafe(false);
assert.equal(metroAcc.metroSpeakerSafe, false);

// Mic Sync Offset sample alignment math (-140 ms BT compensation @ 48 kHz)
assert.equal(computeSampleOffset(-140, 48000), -6720);
assert.equal(computeSampleOffset(100, 48000), 4800);
const impulse = new Float32Array(48000);
impulse[6720] = 0.75;
const alignedEarlier = buildAlignedMicSlice(impulse, 0, 0.5, -140, 48000);
assert.equal(alignedEarlier[0], 0.75, '-140 ms offset must shift sample 6720 to index 0');
const alignedDelayed = buildAlignedMicSlice(impulse, 0, 0.5, 100, 48000);
assert.equal(alignedDelayed[6720 + 4800], 0.75, '+100 ms offset must delay sample by 4800 samples');

// Read-only auto route pill: toggleMicPreference must not exist
assert.equal(typeof CaptureEngine.prototype.toggleMicPreference, 'undefined', 'Manual mic toggle must be removed');

// Verify all 6 curated 17x17x17 .cube LUTs parse cleanly
assert.equal(LUT_PRESETS.length, 6);
for (const preset of LUT_PRESETS) {
  const cubePath = path.join(root, preset.file);
  assert.ok(fs.existsSync(cubePath), `Missing LUT file: ${preset.file}`);
  const parsed = parseCubeLut(fs.readFileSync(cubePath, 'utf8'));
  assert.equal(parsed.size, 17, `Expected 17^3 LUT for ${preset.id}`);
  assert.equal(parsed.data.length, 17 * 17 * 17 * 4);
}

// Verify scheduleCueEnvelope generates 30 ms fade ramps inside cue window
const cueEvents = [];
const mockGain = {
  setValueAtTime: (v, t) => cueEvents.push(['set', v, t]),
  linearRampToValueAtTime: (v, t) => cueEvents.push(['ramp', v, t]),
};
scheduleCueEnvelope(mockGain, 0.8, 10, 0, 10, 2, 7);
assert.ok(cueEvents.some((e) => e[0] === 'set' && e[1] === 0 && e[2] === 12), 'Expected muted start at cue in');
assert.ok(cueEvents.some((e) => e[0] === 'ramp' && e[1] === 0.8 && Math.abs(e[2] - 12.03) < 1e-6), 'Expected 30 ms fade-in');
assert.ok(cueEvents.some((e) => e[0] === 'set' && e[1] === 0.8 && Math.abs(e[2] - 16.97) < 1e-6), 'Expected hold until 30 ms before cue out');
assert.ok(cueEvents.some((e) => e[0] === 'ramp' && e[1] === 0 && e[2] === 17), 'Expected 30 ms fade-out at cue out');

// Verify AndroidManifest CAMERA permission & MainActivity RESOURCE_VIDEO_CAPTURE grant
const manifestText = fs.readFileSync(path.join(root, 'android/app/src/main/AndroidManifest.xml'), 'utf8');
assert.ok(manifestText.includes('android.permission.CAMERA'), 'Manifest must request CAMERA permission');
assert.ok(manifestText.includes('android:largeHeap="true"'), 'Manifest must enable android:largeHeap="true"');
const mainActivityText = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/anish/studio2/MainActivity.java'), 'utf8');
assert.ok(mainActivityText.includes('RESOURCE_VIDEO_CAPTURE'), 'MainActivity must grant RESOURCE_VIDEO_CAPTURE');

// Verify 1080p 12 Mbps video constraints, chunked 512 KB export, portrait framing & sticky header CSS
assert.equal(VIDEO_BITS_PER_SECOND, 12_000_000, 'Expected 12 Mbps video export bitrate');
assert.equal(EXPORT_CHUNK_BYTES, 524288, 'Expected 512 KB chunked export slice size');
const exportBridgeSrc = fs.readFileSync(path.join(root, 'src/native/export-bridge.js'), 'utf8');
assert.ok(!exportBridgeSrc.includes('readAsDataURL'), 'Must never use FileReader.readAsDataURL for full video blobs');
assert.ok(exportBridgeSrc.includes('Filesystem.writeFile') && exportBridgeSrc.includes('Filesystem.appendFile'), 'Must stream via writeFile + appendFile');
const videoRecSrc = fs.readFileSync(path.join(root, 'src/video/video-recorder.js'), 'utf8');
assert.ok(videoRecSrc.includes('ideal: 1920') && videoRecSrc.includes('ideal: 1080'), 'Expected 1080p camera constraints');
assert.ok(videoRecSrc.includes("focusMode: 'continuous'") && videoRecSrc.includes("exposureMode: 'continuous'"), 'Expected continuous focus/exposure constraints');
const stylesSrc = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
assert.ok(stylesSrc.includes('position: sticky') && stylesSrc.includes('background-color: #0D1117') && stylesSrc.includes('env(safe-area-inset-top)'), 'Expected solid sticky header CSS');
assert.ok(stylesSrc.includes('aspect-ratio: var(--video-aspect, 3 / 4)') && stylesSrc.includes('height: auto;'), 'Expected native unstretched 3/4 default framing');
const lutEngineSrc = fs.readFileSync(path.join(root, 'src/video/lut-engine.js'), 'utf8');
assert.ok(!lutEngineSrc.includes('uSplit') && !lutEngineSrc.includes('splitPosition'), 'No 50/50 split uniform allowed in LUT shader');

console.log('DSP, noise removal, LUT parsing, cue envelope, 1080p framing & 24-bit WAV checks OK.');
