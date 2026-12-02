// Generate 48 kHz 16-bit mono acoustic Tanpura & Tabla WAV samples into assets/samples/
import fs from 'node:fs';
import path from 'node:path';

const SAMPLE_RATE = 48000;
const REF_SA_HZ = 261.6256; // C4 reference pitch
const OUT_DIR = path.resolve('assets', 'samples');

function writeWav16(filePath, floatSamples, sampleRate = SAMPLE_RATE) {
  const len = floatSamples.length;
  const dataSize = len * 2;
  const buf = Buffer.alloc(44 + dataSize);

  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);  // PCM
  buf.writeUInt16LE(1, 22);  // Mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < len; i += 1) {
    const s = Math.max(-1, Math.min(1, floatSamples[i]));
    buf.writeInt16LE(s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), 44 + i * 2);
  }
  fs.writeFileSync(filePath, buf);
}

function normalizePeak(samples, targetPeak = 0.88) {
  let max = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const a = Math.abs(samples[i]);
    if (a > max) max = a;
  }
  if (max > 1e-6) {
    const scale = targetPeak / max;
    for (let i = 0; i < samples.length; i += 1) {
      samples[i] *= scale;
    }
  }
  return samples;
}

/** Synthesize a jawari-rich plucked Tanpura string sample with smooth decay tail. */
function renderTanpuraString(freqHz, durationSec = 4.6, isLowKharaj = false) {
  const len = Math.floor(SAMPLE_RATE * durationSec);
  const out = new Float32Array(len);
  const harmonics = isLowKharaj ? 24 : 20;

  // Deterministic pseudo-random phases for organic string shimmer
  const phases = new Float32Array(harmonics + 1);
  for (let n = 1; n <= harmonics; n += 1) {
    phases[n] = ((n * 1.6180339) % 1) * Math.PI * 2;
  }

  for (let i = 0; i < len; i += 1) {
    const t = i / SAMPLE_RATE;
    // Soft finger-roll pluck envelope + long exponential sustain
    const attack = Math.min(1, t / 0.068);
    const attackCurve = attack * attack * (3 - 2 * attack);
    const decay = Math.exp(-t * (isLowKharaj ? 0.56 : 0.64));
    const tailFade = t > durationSec - 0.22 ? Math.max(0, (durationSec - t) / 0.22) : 1;

    let sample = 0;
    for (let n = 1; n <= harmonics; n += 1) {
      // Slight string stiffness + curved bridge (jawari) harmonic bloom between 0.15s and 0.65s
      const stiffFreq = freqHz * n * Math.sqrt(1 + 0.000038 * n * n);
      if (stiffFreq > 7200) break;

      const bloomDelay = Math.min(0.45, n * 0.018);
      const jawariEnv = n <= 2
        ? 1.0
        : (0.25 + 0.75 * Math.min(1, Math.max(0, (t - bloomDelay) / 0.42))) * Math.exp(-t * n * 0.045);

      const amp = (1 / Math.pow(n, 0.88)) * (n % 2 === 0 ? 0.76 : 1.0) * jawariEnv;
      // Subtle slow beating between jawari overtones
      const vibrato = 0.00025 * Math.sin(2 * Math.PI * 0.8 * t + n);
      sample += amp * Math.sin(2 * Math.PI * stiffFreq * (t + vibrato) + phases[n]);
    }

    // Gentle asymmetric bridge saturation for warm overtone density
    const driven = Math.tanh(sample * 0.34 + 0.03 * sample * sample);
    out[i] = driven * attackCurve * decay * tailFade;
  }

  return normalizePeak(out, 0.86);
}

/** Deterministic noise generator for Tabla skin transient. */
function makeRng(seedStart = 42197) {
  let s = seedStart >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 0xffffffff) * 2 - 1;
  };
}

/** Render Dayan membrane (pitched to C4=261.63Hz). */
function addDayan(out, { open = true, bright = false, damped = false, level = 0.75, rng }) {
  const len = out.length;
  const f1 = REF_SA_HZ;
  const f2 = REF_SA_HZ * (bright ? 2.0 : 1.505);
  const f3 = REF_SA_HZ * 2.98;
  let lpNoise = 0;

  for (let i = 0; i < len; i += 1) {
    const t = i / SAMPLE_RATE;
    const attack = Math.min(1, t / 0.003);
    const tailFade = i > len - 480 ? (len - i) / 480 : 1;

    // Initial pitch drop on membrane impact
    const pitchBend = 1 + 0.035 * Math.exp(-t / 0.018);
    const decay1 = damped ? Math.exp(-t / 0.032) : (open ? Math.exp(-t / 0.19) : Math.exp(-t / 0.065));
    const decay2 = damped ? Math.exp(-t / 0.018) : (open ? Math.exp(-t / 0.14) : Math.exp(-t / 0.045));

    const tone =
      0.66 * Math.sin(2 * Math.PI * f1 * pitchBend * t) * decay1 +
      (bright ? 0.36 : 0.24) * Math.sin(2 * Math.PI * f2 * t) * decay2 +
      (bright ? 0.14 : 0.06) * Math.sin(2 * Math.PI * f3 * t) * Math.exp(-t / 0.055);

    // Skin/rim click transient
    const n = rng();
    lpNoise += 0.38 * (n - lpNoise);
    const transient = lpNoise * Math.exp(-t / (damped ? 0.009 : 0.014)) * (bright ? 0.42 : 0.28);

    out[i] += (tone + transient) * attack * tailFade * level;
  }
}

/** Render Bayan kettle bass drum (with authentic meend pitch glide). */
function addBayan(out, { open = true, slap = false, level = 0.85, rng }) {
  const len = out.length;
  let phase = 0;
  let lp = 0;

  for (let i = 0; i < len; i += 1) {
    const t = i / SAMPLE_RATE;
    const attack = Math.min(1, t / (slap ? 0.002 : 0.007));
    const tailFade = i > len - 480 ? (len - i) / 480 : 1;

    if (slap) {
      const f = 185 * Math.exp(-t / 0.018) + 95;
      phase += (2 * Math.PI * f) / SAMPLE_RATE;
      const n = rng();
      lp += 0.28 * (n - lp);
      const body = Math.sin(phase) * Math.exp(-t / 0.028) + lp * Math.exp(-t / 0.014) * 0.65;
      out[i] += body * attack * tailFade * level;
    } else {
      // Classic Bayan meend: dip then gentle upward bloom
      const freq = open
        ? 122 * Math.exp(-t / 0.035) + 74 + 14 * (1 - Math.exp(-t / 0.14))
        : 130 * Math.exp(-t / 0.022) + 70;
      phase += (2 * Math.PI * freq) / SAMPLE_RATE;
      const decay = open ? Math.exp(-t / 0.17) : Math.exp(-t / 0.045);
      const body = 0.88 * Math.sin(phase) + 0.18 * Math.sin(phase * 2.02) * Math.exp(-t / 0.06);
      out[i] += body * decay * attack * tailFade * level;
    }
  }
}

function renderTablaBol(spec) {
  const len = Math.floor(SAMPLE_RATE * spec.durationSec);
  const out = new Float32Array(len);
  const rng = makeRng(spec.seed);
  if (spec.dayan) addDayan(out, { ...spec.dayan, rng });
  if (spec.bayan) addBayan(out, { ...spec.bayan, rng });
  return normalizePeak(out, 0.88);
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const tanpuraSpecs = [
    ['tanpura-pa.wav', REF_SA_HZ * 0.75, 4.6, false],
    ['tanpura-ma.wav', REF_SA_HZ * (2 / 3), 4.6, false],
    ['tanpura-ni.wav', REF_SA_HZ * (15 / 16), 4.6, false],
    ['tanpura-sa-mid.wav', REF_SA_HZ, 4.6, false],
    ['tanpura-sa-low.wav', REF_SA_HZ * 0.5, 4.8, true],
  ];

  for (const [filename, hz, dur, isLow] of tanpuraSpecs) {
    const samples = renderTanpuraString(hz, dur, isLow);
    writeWav16(path.join(OUT_DIR, filename), samples);
  }

  const tablaSpecs = [
    ['bol-na.wav', { durationSec: 0.45, seed: 101, dayan: { open: true, bright: true, level: 0.9 } }],
    ['bol-tin.wav', { durationSec: 0.52, seed: 102, dayan: { open: true, bright: false, level: 0.85 } }],
    ['bol-tun.wav', { durationSec: 0.55, seed: 103, dayan: { open: true, bright: false, level: 0.82 } }],
    ['bol-ge.wav', { durationSec: 0.48, seed: 104, bayan: { open: true, level: 0.92 } }],
    ['bol-dha.wav', { durationSec: 0.52, seed: 105, dayan: { open: true, bright: true, level: 0.78 }, bayan: { open: true, level: 0.82 } }],
    ['bol-dhin.wav', { durationSec: 0.55, seed: 106, dayan: { open: true, bright: false, level: 0.72 }, bayan: { open: true, level: 0.85 } }],
    ['bol-ti.wav', { durationSec: 0.16, seed: 107, dayan: { open: false, bright: true, damped: true, level: 0.8 } }],
    ['bol-te.wav', { durationSec: 0.14, seed: 108, dayan: { open: false, bright: false, damped: true, level: 0.76 } }],
    ['bol-kat.wav', { durationSec: 0.16, seed: 109, bayan: { open: false, slap: true, level: 0.86 } }],
  ];

  for (const [filename, spec] of tablaSpecs) {
    const samples = renderTablaBol(spec);
    writeWav16(path.join(OUT_DIR, filename), samples);
  }

  console.log(`Generated ${tanpuraSpecs.length + tablaSpecs.length} 48 kHz WAV samples in assets/samples/`);
}

main();
