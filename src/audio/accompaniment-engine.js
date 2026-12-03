// Authentic Sample-Based Tanpura + WSOLA Tabla Engine (ported from Studio v1)

export const SA_NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const FIRST_STRING_RATIOS = {
  Pa: 0.75,
  Ma: 2 / 3,
  Ni: 15 / 16,
  Sa: 1.0,
};

const NOTES_12 = [
  { name: 'A',  file: 'a-tanpura-thick.mp3',  semitone: 0 },
  { name: 'A#', file: 'bb-tanpura-thick.mp3', semitone: 1 },
  { name: 'B',  file: 'b-tanpura-thick.mp3',  semitone: 2 },
  { name: 'C',  file: 'c-tanpura-thick.mp3',  semitone: 3 },
  { name: 'C#', file: 'db-tanpura-thick.mp3', semitone: 4 },
  { name: 'D',  file: 'd-tanpura-thick.mp3',  semitone: 5 },
  { name: 'D#', file: 'eb-tanpura-thick.mp3', semitone: 6 },
  { name: 'E',  file: 'e-tanpura-thick.mp3',  semitone: 7 },
  { name: 'F',  file: 'f-tanpura-thick.mp3',  semitone: 8 },
  { name: 'F#', file: 'gb-tanpura-thick.mp3', semitone: 9 },
  { name: 'G',  file: 'g-tanpura-thick.mp3',  semitone: 10 },
  { name: 'G#', file: 'ab-tanpura-thick.mp3', semitone: 11 },
];

const TABLA_STROKES = ['dha', 'dhin', 'na', 'tin', 'ta', 'ge', 'ke', 'kat', 'ti', 'ra'];
const BAYAN_STROKES = new Set(['ge', 'ke', 'kat']);
const DAYAN_STROKES = new Set(['na', 'tin', 'ta', 'ti', 'ra']);
const BAYAN_MEEND_STROKES = new Set(['dha', 'dhin', 'ge']);
const OPEN_DAYAN_STROKES = new Set(['na', 'tin', 'dhin']);
const CHOKE_STROKES = new Set(['kat', 'ti', 'ta', 'ke']);
const SWUNG_TAALS = new Set(['keherwa', 'dadra']);

export const TAAL_PATTERNS = {
  Teentaal: [
    'dha', 'dhin', 'dhin', 'dha',
    'dha', 'dhin', 'dhin', 'dha',
    'dha', 'tin', 'tin', 'ta',
    'ta', 'dhin', 'dhin', 'dha',
  ],
  Jhaptaal: [
    'dhin', 'na',
    'dhin', 'dhin', 'na',
    'tin', 'na',
    'dhin', 'dhin', 'na',
  ],
  Ektaal: [
    'dhin', 'dhin',
    ['dha', 'ge'], ['ti', 'ra', 'ke', 'ta'],
    'tin', 'na',
    'kat', 'ta',
    ['dha', 'ge'], ['ti', 'ra', 'ke', 'ta'],
    'dhin', 'na',
  ],
  Rupak: [
    'tin', 'tin', 'na',
    'dhin', 'na',
    'dhin', 'na',
  ],
  Dadra: [
    'dha', 'dhin', 'na',
    'dha', 'tin', 'na',
  ],
  Keherwa: [
    'dha', 'ge', 'na', 'ti',
    'na', 'ke', 'dhin', 'na',
  ],
};

const TAAL_MARKERS = {
  teentaal: { 0: 'X', 4: '2', 8: '0', 12: '3' },
  jhaptaal: { 0: 'X', 2: '2', 5: '0', 7: '3' },
  ektaal: { 0: 'X', 2: '0', 4: '2', 6: '0', 8: '3', 10: '4' },
  rupak: { 0: '0', 3: '2', 5: '3' },
  dadra: { 0: 'X', 3: '0' },
  keherwa: { 0: 'X', 4: '0' },
};

export const SAMPLE_MANIFEST = {
  ...Object.fromEntries(NOTES_12.map((n) => [`tanpura-${n.name}`, `assets/samples/tanpura/${n.file}`])),
  ...Object.fromEntries(TABLA_STROKES.map((s) => [`tabla-${s}`, `assets/samples/tabla/${s}.wav`])),
  'loop-teentaal': 'assets/samples/tabla-loops/teentaal.mp3',
  'loop-jhaptaal': 'assets/samples/tabla-loops/jhaptaal.mp3',
  'loop-ektaal': 'assets/samples/tabla-loops/ektaal.mp3',
  'loop-rupak': 'assets/samples/tabla-loops/rupak.mp3',
  'loop-dadra': 'assets/samples/tabla-loops/dadra.mp3',
  'loop-keherwa': 'assets/samples/tabla-loops/keherwa.mp3',
};

const MANIFEST_JSON_URL = 'assets/samples/tabla-loops/manifest.json';

function clamp(v, mn, mx) {
  return Math.max(mn, Math.min(mx, v));
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function nextRand() {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Compute middle-octave Sa frequency in Hz from note name and [-50, +50] cents. */
export function getSaFrequency(noteName = 'C#', cents = 0) {
  const idx = Math.max(0, SA_NOTES.indexOf(noteName));
  const semitoneFromA4 = idx - 9;
  const baseHz = 440 * Math.pow(2, semitoneFromA4 / 12);
  return baseHz * Math.pow(2, cents / 1200);
}

function getCentsRatio(cents = 0) {
  return Math.pow(2, (cents || 0) / 1200);
}

function getDayanRate(noteName, cents = 0) {
  const entry = NOTES_12.find((n) => n.name === noteName);
  const semitone = entry ? entry.semitone : 3;
  let diff = semitone - 3;
  if (diff > 6) diff -= 12;
  if (diff < -5) diff += 12;
  return Math.pow(2, diff / 12) * getCentsRatio(cents);
}

function getStrokeRate(stroke, noteName, cents = 0) {
  const cRatio = getCentsRatio(cents);
  if (BAYAN_STROKES.has(stroke)) return cRatio;
  if (DAYAN_STROKES.has(stroke)) return getDayanRate(noteName, cents);
  return (cRatio + getDayanRate(noteName, cents)) * 0.5;
}

function getStrokePan(stroke) {
  if (BAYAN_STROKES.has(stroke)) return -0.22;
  if (DAYAN_STROKES.has(stroke)) return 0.22;
  return 0.04;
}

/** Short 180 ms stereo early-reflection room impulse response for Tabla Acoustic Bus. */
function createTablaRoomIR(ctx) {
  const sr = ctx.sampleRate || 48000;
  const len = Math.max(512, Math.floor(0.18 * sr));
  const buf = ctx.createBuffer(2, len, sr);
  const l = buf.getChannelData(0);
  const r = buf.getChannelData(1);
  const rng = mulberry32(0x7A8B1A01);
  let lpL = 0;
  let lpR = 0;
  for (let i = 0; i < len; i += 1) {
    const env = Math.exp(-(i / sr) * 22);
    lpL = lpL * 0.65 + (rng() * 2 - 1) * 0.35;
    lpR = lpR * 0.65 + (rng() * 2 - 1) * 0.35;
    l[i] = lpL * env * 0.35;
    r[i] = lpR * env * 0.35;
  }
  return buf;
}

/** Wooden-shell body warmth (+2 dB @ 200 Hz) + short stereo room ambience for Tabla. */
function buildTablaAcousticBus(ctx, destNode) {
  const now = ctx.currentTime || 0;
  const input = ctx.createGain();
  const bodyEq = ctx.createBiquadFilter();
  bodyEq.type = 'peaking';
  bodyEq.frequency.setValueAtTime(200, now);
  bodyEq.Q.setValueAtTime(1.1, now);
  bodyEq.gain.setValueAtTime(2.0, now);

  const dryGain = ctx.createGain();
  dryGain.gain.setValueAtTime(0.86, now);

  const wetGain = ctx.createGain();
  wetGain.gain.setValueAtTime(0.24, now);

  const convolver = ctx.createConvolver();
  convolver.normalize = true;
  convolver.buffer = createTablaRoomIR(ctx);

  input.connect(bodyEq);
  bodyEq.connect(dryGain);
  dryGain.connect(destNode);
  bodyEq.connect(convolver);
  convolver.connect(wetGain);
  wetGain.connect(destNode);

  return { input, bodyEq, dryGain, wetGain, convolver };
}

/** Warm speaker-friendly EQ bus: +2.5 dB @ 210 Hz, 3.4 kHz -5.5 dB high-shelf + 7.5 kHz low-pass + limiter. */
export function createAccompanimentBus(ctx, destination) {
  const now = ctx.currentTime || 0;
  const warmth = ctx.createBiquadFilter();
  warmth.type = 'peaking';
  warmth.frequency.setValueAtTime(210, now);
  warmth.gain.setValueAtTime(2.5, now);
  warmth.Q.setValueAtTime(1.0, now);

  const highShelf = ctx.createBiquadFilter();
  highShelf.type = 'highshelf';
  highShelf.frequency.setValueAtTime(3400, now);
  highShelf.gain.setValueAtTime(-5.5, now);

  const lowPass = ctx.createBiquadFilter();
  lowPass.type = 'lowpass';
  lowPass.frequency.setValueAtTime(7500, now);
  lowPass.Q.setValueAtTime(0.707, now);

  const safetyLimiter = ctx.createDynamicsCompressor();
  safetyLimiter.threshold.value = -4;
  safetyLimiter.knee.value = 6;
  safetyLimiter.ratio.value = 6;
  safetyLimiter.attack.value = 0.003;
  safetyLimiter.release.value = 0.1;

  const masterGain = ctx.createGain();
  masterGain.gain.value = 1.0;

  warmth.connect(highShelf);
  highShelf.connect(lowPass);
  lowPass.connect(safetyLimiter);
  safetyLimiter.connect(masterGain);
  masterGain.connect(destination);

  return { input: warmth, masterGain };
}

/** WSOLA pitch-preserving time-stretcher for real recorded Tabla loop MP3s. */
function timeStretchAudioBufferWSOLA(ctx, srcBuffer, tempoRatio) {
  if (!srcBuffer || Math.abs(tempoRatio - 1.0) < 0.004) return srcBuffer;
  const sr = srcBuffer.sampleRate || 48000;
  const nCh = srcBuffer.numberOfChannels;
  const inLen = srcBuffer.length;
  const outLen = Math.max(1024, Math.round(inLen / tempoRatio));

  const winSize = Math.max(256, Math.floor(0.032 * sr) & ~1);
  const hopOut = winSize >> 1;
  const searchRadius = Math.floor(0.008 * sr);

  const hann = new Float32Array(winSize);
  for (let i = 0; i < winSize; i += 1) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / winSize));
  }

  const inCh = [];
  const outCh = [];
  for (let c = 0; c < nCh; c += 1) {
    inCh.push(srcBuffer.getChannelData(c));
    outCh.push(new Float32Array(outLen));
  }

  const monoIn = new Float32Array(inLen);
  const monoOut = new Float32Array(outLen);
  if (nCh === 1) {
    monoIn.set(inCh[0]);
  } else {
    for (let i = 0; i < inLen; i += 1) {
      monoIn[i] = 0.5 * (inCh[0][i] + inCh[1][i]);
    }
  }

  for (let outPos = 0; outPos < outLen; outPos += hopOut) {
    const inNominal = Math.round(outPos * tempoRatio) % inLen;
    let bestDelta = 0;

    if (outPos > 0) {
      let bestCorr = -Infinity;
      for (let d = -searchRadius; d <= searchRadius; d += 4) {
        let corr = 0;
        let norm = 1e-9;
        for (let j = 0; j < hopOut; j += 2) {
          const oIdx = (outPos + j) % outLen;
          const iIdx = ((inNominal + d + j) % inLen + inLen) % inLen;
          const a = monoOut[oIdx];
          const b = monoIn[iIdx];
          corr += a * b;
          norm += b * b;
        }
        const score = corr / Math.sqrt(norm);
        if (score > bestCorr) {
          bestCorr = score;
          bestDelta = d;
        }
      }
    }

    const inStart = inNominal + bestDelta;
    for (let i = 0; i < winSize; i += 1) {
      const oIdx = (outPos + i) % outLen;
      const iIdx = ((inStart + i) % inLen + inLen) % inLen;
      const w = hann[i];
      monoOut[oIdx] += monoIn[iIdx] * w;
      for (let c = 0; c < nCh; c += 1) {
        outCh[c][oIdx] += inCh[c][iIdx] * w;
      }
    }
  }

  const outBuf = ctx.createBuffer(nCh, outLen, sr);
  for (let c = 0; c < nCh; c += 1) {
    const ch = outCh[c];
    for (let i = 0; i < outLen; i += 1) {
      if (ch[i] > 0.99) ch[i] = 0.99;
      else if (ch[i] < -0.99) ch[i] = -0.99;
    }
    outBuf.copyToChannel(ch, c);
  }
  return outBuf;
}

/** Schedule one expressive real-sample Tabla stroke (meend + choke + velocity LPF). */
function playExpressiveStroke(ctx, busInput, time, stroke, velocity, opts) {
  const { noteName, cents, isAccent, isDrut, tablaBuffers, openDayanVoices, rng } = opts;
  const r = rng || Math.random;
  const baseRate = getStrokeRate(stroke, noteName, cents);
  const detuneRate = baseRate * Math.pow(2, ((r() * 2 - 1) * 4.0) / 1200);
  const finalVel = clamp(velocity * (0.94 + r() * 0.12), 0.05, 1.25);

  if (CHOKE_STROKES.has(stroke) && openDayanVoices) {
    const chokeMs = isDrut ? 0.016 : 0.025;
    for (let i = openDayanVoices.length - 1; i >= 0; i -= 1) {
      const v = openDayanVoices[i];
      if (v.endTime > time && v.startTime <= time) {
        try {
          v.gainNode.gain.cancelScheduledValues(time);
          v.gainNode.gain.setValueAtTime(Math.max(0.0001, v.lastGain), time);
          v.gainNode.gain.linearRampToValueAtTime(0.0001, time + chokeMs);
        } catch {}
        openDayanVoices.splice(i, 1);
      } else if (v.endTime <= time) {
        openDayanVoices.splice(i, 1);
      }
    }
  }

  const lpf = ctx.createBiquadFilter();
  lpf.type = 'lowpass';
  lpf.frequency.setValueAtTime(clamp(2800 + ((finalVel - 0.45) / 0.65) * 6200, 2600, 9500), time);
  lpf.Q.setValueAtTime(0.7, time);

  let outNode = busInput;
  if (typeof ctx.createStereoPanner === 'function') {
    const pan = ctx.createStereoPanner();
    pan.pan.setValueAtTime(getStrokePan(stroke), time);
    pan.connect(busInput);
    outNode = pan;
  }
  lpf.connect(outNode);

  const g = ctx.createGain();
  g.gain.setValueAtTime(finalVel, time);
  if (isDrut && !CHOKE_STROKES.has(stroke)) {
    g.gain.setValueAtTime(finalVel, time + 0.11);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.24);
  }
  g.connect(lpf);

  const buf = tablaBuffers && tablaBuffers.get(stroke);
  if (!buf) return;

  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.playbackRate.setValueAtTime(detuneRate, time);

  if (BAYAN_MEEND_STROKES.has(stroke)) {
    const meendBoost = isAccent ? (1.065 + r() * 0.025) : (1.04 + r() * 0.025);
    const glideDur = isDrut ? (0.065 + r() * 0.035) : (0.09 + r() * 0.07);
    src.playbackRate.linearRampToValueAtTime(detuneRate * meendBoost, time + glideDur);
  }

  src.connect(g);
  src.start(time);

  if (OPEN_DAYAN_STROKES.has(stroke) && openDayanVoices) {
    openDayanVoices.push({
      gainNode: g,
      startTime: time,
      endTime: time + Math.min(isDrut ? 0.25 : 0.6, buf.duration || 0.4),
      lastGain: finalVel,
    });
  }
}

function getMatraFeel(taalId, matra, beatSec, rng, bpm) {
  const markers = TAAL_MARKERS[taalId] || TAAL_MARKERS.teentaal;
  const marker = markers[matra] || '';
  const isSam = marker === 'X';
  const isTali = Boolean(marker && marker !== '0' && marker !== 'X');
  const isKhali = marker === '0';
  const isDrut = (bpm || 120) > 155;

  let swingOffsetSec = 0;
  if (SWUNG_TAALS.has(taalId) && (matra % 2 === 1)) {
    swingOffsetSec = Math.min(isDrut ? 0.006 : 0.016, beatSec * (isDrut ? 0.015 : 0.028));
  }
  const jitterSpan = isDrut ? 0.003 : (isSam ? 0.002 : 0.015);
  const microTimingSec = (rng() - 0.5) * jitterSpan;
  const baseVel = isSam ? 1.06 : (isKhali ? 0.82 : (isTali ? 0.94 : 0.86));

  return {
    marker,
    isSam,
    isDrut,
    isAccent: isSam || isTali,
    offsetSec: swingOffsetSec + microTimingSec,
    baseVel,
  };
}

function scheduleVariationFill(ctx, busInput, matraTime, beatSec, strokeOpts, cycleNum, matra, totalMatras) {
  const isPreSam = matra === totalMatras - 1;
  if (isPreSam && (cycleNum + 1) % 8 === 0) {
    const fillPattern = ['ti', 'ra', 'ke', 'ta'];
    const subDur = beatSec / fillPattern.length;
    fillPattern.forEach((s, i) => {
      const t = Math.max((ctx.currentTime || 0) + 0.002, matraTime + i * subDur);
      playExpressiveStroke(ctx, busInput, t, s, 0.44 + i * 0.05, { ...strokeOpts, isAccent: i === 3 });
    });
  }
}

function scheduleMetronomeClick(ctx, targetNode, when, isBeatOne) {
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(isBeatOne ? 1240 : 860, when);
  osc.frequency.exponentialRampToValueAtTime(isBeatOne ? 880 : 620, when + 0.028);

  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, when);
  env.gain.linearRampToValueAtTime(isBeatOne ? 0.52 : 0.36, when + 0.002);
  env.gain.exponentialRampToValueAtTime(0.0001, when + (isBeatOne ? 0.042 : 0.032));

  osc.connect(env);
  env.connect(targetNode);
  osc.start(when);
  osc.stop(when + 0.05);
}

function triggerHapticTap(isBeatOne) {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(isBeatOne ? 18 : 10);
    } catch {}
  }
}

/** Schedule smooth 30 ms gain ramps at cue boundaries (used identically by live playback & OfflineAudioContext). */
export function scheduleCueEnvelope(gainParam, baseGain, startCtxTime, offsetSec, durationSec, cueInSec = null, cueOutSec = null) {
  const RAMP = 0.03; // 30 ms anti-click cue fade
  const cueIn = cueInSec !== null && cueInSec !== undefined ? Number(cueInSec) : 0;
  const cueOut = cueOutSec !== null && cueOutSec !== undefined ? Number(cueOutSec) : Infinity;
  const relIn = cueIn - offsetSec;
  const relOut = cueOut - offsetSec;

  if (typeof gainParam.cancelScheduledValues === 'function') {
    gainParam.cancelScheduledValues(startCtxTime);
  }
  if (baseGain <= 0 || relOut <= 0 || relIn >= durationSec) {
    gainParam.setValueAtTime(0, startCtxTime);
    return;
  }

  if (relIn > 0.001) {
    gainParam.setValueAtTime(0, startCtxTime);
    gainParam.setValueAtTime(0, startCtxTime + relIn);
    gainParam.linearRampToValueAtTime(baseGain, startCtxTime + Math.min(durationSec, relIn + RAMP));
  } else {
    gainParam.setValueAtTime(baseGain, startCtxTime);
  }

  if (Number.isFinite(relOut) && relOut < durationSec) {
    const fadeStart = Math.max(relIn > 0 ? relIn + RAMP : 0, relOut - RAMP);
    gainParam.setValueAtTime(baseGain, startCtxTime + fadeStart);
    gainParam.linearRampToValueAtTime(0, startCtxTime + relOut);
  }
}

export class AccompanimentEngine {
  constructor(initialParams = {}) {
    this.params = {
      tanpuraOn: true,
      sa: 'C#',
      cents: 0,
      string: 'Pa',
      tanpuraVol: 85,
      tablaOn: true,
      taal: 'Teentaal',
      bpm: 96,
      tablaVol: 85,
      metroOn: false,
      metroBpm: 100,
      metroBeatsPerBar: 4,
      metroVol: 85,
      tanpuraCueInSec: null,
      tanpuraCueOutSec: null,
      tablaCueInSec: null,
      tablaCueOutSec: null,
      ...initialParams,
    };
    this.ctx = null;
    this.bus = null;
    this.tanpuraGainNode = null;
    this.tanpuraStringFilter = null;
    this.tablaGainNode = null;
    this.tablaBus = null;
    this.metroGainNode = null;
    this.metroSpeakerSafe = false;

    this.tanpuraSource = null;
    this.tablaLoopSource = null;
    this.openDayanVoices = [];
    this._liveRng = mulberry32(0x41B1A001);

    this.rawBytes = new Map();
    this.buffers = new Map();
    this.tablaLoopManifest = null;
    this.stretchedLoopCache = new Map();
    this._fetchPromise = null;
    this._decodePromise = null;

    this.isRunning = false;
    this.schedulerId = null;
    this.uiTimers = new Set();
    this.nextBeatTime = 0;
    this.beatStep = 0;
    this.nextMetroTime = 0;
    this.metroStep = 0;
    this.onBeatCallback = null;
    this.onMetroBeatCallback = null;
  }

  /** Pre-fetch real Tanpura MP3s, Tabla stroke WAVs, Tabla loop MP3s, and loop manifest. */
  preloadRawSamples() {
    if (!this._fetchPromise) {
      this._fetchPromise = Promise.all([
        fetch(MANIFEST_JSON_URL)
          .then((r) => (r.ok ? r.json() : null))
          .then((json) => { this.tablaLoopManifest = json; })
          .catch(() => {}),
        ...Object.entries(SAMPLE_MANIFEST).map(async ([key, url]) => {
          const res = await fetch(url);
          if (!res.ok) throw new Error(`Failed to load sample ${url} (${res.status})`);
          this.rawBytes.set(key, await res.arrayBuffer());
        }),
      ]);
    }
    return this._fetchPromise;
  }

  /** Ensure AudioContext, gain nodes, first-string tone shaper, and speaker-EQ bus exist. */
  ensureContext(existingCtx = null, destination = null) {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = existingCtx || new AudioCtx({ sampleRate: 48000 });
      this.bus = createAccompanimentBus(this.ctx, destination || this.ctx.destination);

      this.tanpuraGainNode = this.ctx.createGain();
      this.tanpuraStringFilter = this.ctx.createBiquadFilter();
      this.tanpuraStringFilter.type = 'peaking';
      this.tanpuraStringFilter.Q.value = 3.0;
      this.tanpuraGainNode.connect(this.tanpuraStringFilter);
      this.tanpuraStringFilter.connect(this.bus.input);

      this.tablaGainNode = this.ctx.createGain();
      this.tablaGainNode.connect(this.bus.input);

      this.metroGainNode = this.ctx.createGain();
      this.metroGainNode.connect(this.bus.input);

      this._applyFirstStringTone();
      this._applyGains();
    }
    return this.ctx;
  }

  /** Load and decode all real Tanpura & Tabla buffers for the active (or provided) AudioContext. */
  async loadSamples(targetCtx = null) {
    const ctx = targetCtx || this.ensureContext();
    await this.preloadRawSamples();

    if (targetCtx && targetCtx !== this.ctx) {
      const decodedMap = new Map();
      await Promise.all(
        Array.from(this.rawBytes.entries()).map(async ([key, arrBuf]) => {
          decodedMap.set(key, await targetCtx.decodeAudioData(arrBuf.slice(0)));
        })
      );
      return decodedMap;
    }

    if (this.buffers.size === Object.keys(SAMPLE_MANIFEST).length) {
      return this.buffers;
    }

    if (!this._decodePromise) {
      this._decodePromise = Promise.all(
        Array.from(this.rawBytes.entries()).map(async ([key, arrBuf]) => {
          const decoded = await ctx.decodeAudioData(arrBuf.slice(0));
          this.buffers.set(key, decoded);
        })
      ).catch((err) => {
        this._decodePromise = null;
        throw err;
      });
    }
    await this._decodePromise;
    return this.buffers;
  }

  async resumeContext() {
    this.ensureContext();
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    await this.loadSamples(this.ctx);
    return this.ctx;
  }

  setOnBeat(cb) {
    this.onBeatCallback = cb;
  }

  setOnMetroBeat(cb) {
    this.onMetroBeatCallback = cb;
  }

  setMetronomeSpeakerSafe(active) {
    this.metroSpeakerSafe = Boolean(active);
    this._applyGains();
  }

  /** Instantaneous Metronome volume update via setTargetAtTime(..., 0.015) up to 200%. */
  setMetronomeVolume(vol) {
    const clamped = clamp(Number(vol), 0, 200);
    this.params.metroVol = clamped;
    if (this.ctx && this.metroGainNode) {
      const gain = (this.params.metroOn && !this.metroSpeakerSafe) ? clamped / 100 : 0;
      this.metroGainNode.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.015);
    }
  }

  getParams() {
    return { ...this.params };
  }

  /** Instantaneous Tanpura volume update via setTargetAtTime(..., 0.015) up to 200%. */
  setTanpuraVolume(vol) {
    const clamped = clamp(Number(vol), 0, 200);
    this.params.tanpuraVol = clamped;
    if (this.ctx && this.tanpuraGainNode) {
      const gain = this.params.tanpuraOn ? clamped / 100 : 0;
      this.tanpuraGainNode.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.015);
    }
  }

  /** Instantaneous Tabla volume update via setTargetAtTime(..., 0.015) up to 200%. */
  setTablaVolume(vol) {
    const clamped = clamp(Number(vol), 0, 200);
    this.params.tablaVol = clamped;
    if (this.ctx && this.tablaGainNode) {
      const gain = this.params.tablaOn ? clamped / 100 : 0;
      this.tablaGainNode.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.015);
    }
  }

  updateParams(patch) {
    Object.assign(this.params, patch);
    this._applyGains();
    this._applyFirstStringTone();

    if (this.ctx) {
      const now = this.ctx.currentTime;
      if (this.tanpuraSource) {
        this.tanpuraSource.playbackRate.setTargetAtTime(getCentsRatio(this.params.cents), now, 0.02);
      }
      if (this.tablaLoopSource) {
        const taalId = (this.params.taal || 'Teentaal').toLowerCase();
        this.tablaLoopSource.playbackRate.setTargetAtTime(
          this._getLoopPitchRate(taalId, this.params.sa, this.params.cents),
          now,
          0.03
        );
      }
    }
  }

  _applyFirstStringTone(filterNode = this.tanpuraStringFilter, params = this.params, ctx = this.ctx) {
    if (!filterNode || !ctx) return;
    const now = ctx.currentTime || 0;
    const saHz = getSaFrequency(params.sa, params.cents);
    const ratio = FIRST_STRING_RATIOS[params.string] ?? 0.75;
    // Emphasize chosen 1st string (Ma/Ni/Sa) gently over the real Pa-Sa-Sa-Sa drone
    const freq = clamp(saHz * ratio, 110, 600);
    const boostDb = params.string === 'Pa' ? 0 : 3.5;
    filterNode.frequency.setTargetAtTime(freq, now, 0.03);
    filterNode.gain.setTargetAtTime(boostDb, now, 0.03);
  }

  _applyGains() {
    if (!this.ctx || !this.tanpuraGainNode || !this.tablaGainNode) return;
    const now = this.ctx.currentTime;
    const tVol = this.params.tanpuraOn ? this.params.tanpuraVol / 100 : 0;
    const bVol = this.params.tablaOn ? this.params.tablaVol / 100 : 0;
    const mVol = (this.params.metroOn && !this.metroSpeakerSafe) ? this.params.metroVol / 100 : 0;
    this.tanpuraGainNode.gain.setTargetAtTime(tVol, now, 0.015);
    this.tablaGainNode.gain.setTargetAtTime(bVol, now, 0.015);
    if (this.metroGainNode) {
      this.metroGainNode.gain.setTargetAtTime(mVol, now, 0.015);
    }
  }

  _getLoopPitchRate(taalId, scaleNote = this.params.sa, cents = this.params.cents) {
    const meta = this.tablaLoopManifest && this.tablaLoopManifest[taalId];
    const nativeSa = (meta && meta.nativeSa) || 'C';
    const sel = NOTES_12.find((n) => n.name === scaleNote);
    const nat = NOTES_12.find((n) => n.name === nativeSa);
    let semiDiff = (sel && nat) ? (sel.semitone - nat.semitone) : 0;
    if (semiDiff > 6) semiDiff -= 12;
    if (semiDiff < -5) semiDiff += 12;
    const minorShift = clamp(semiDiff, -2, 2);
    return Math.pow(2, minorShift / 12) * getCentsRatio(cents);
  }

  _getStretchedTablaLoop(ctx, taalId, targetBpm, rawMap = this.buffers) {
    const rawBuf = rawMap.get(`loop-${taalId}`);
    if (!rawBuf) return null;
    const meta = this.tablaLoopManifest && this.tablaLoopManifest[taalId];
    const nativeBpm = (meta && meta.nativeBpm) || 120;
    const bpm = clamp(targetBpm || nativeBpm, 30, 300);
    const tempoRatio = bpm / nativeBpm;
    if (Math.abs(tempoRatio - 1.0) < 0.004) return rawBuf;

    const key = `${taalId}:${bpm}:${rawBuf.sampleRate}:${ctx === this.ctx ? 'live' : 'offline'}`;
    if (this.stretchedLoopCache.has(key)) {
      return this.stretchedLoopCache.get(key);
    }
    const stretched = timeStretchAudioBufferWSOLA(ctx, rawBuf, tempoRatio);
    if (this.stretchedLoopCache.size > 14) {
      const firstKey = this.stretchedLoopCache.keys().next().value;
      this.stretchedLoopCache.delete(firstKey);
    }
    this.stretchedLoopCache.set(key, stretched);
    return stretched;
  }

  _getTablaStrokeMap(decodedMap = this.buffers) {
    const strokes = new Map();
    for (const s of TABLA_STROKES) {
      const b = decodedMap.get(`tabla-${s}`);
      if (b) strokes.set(s, b);
    }
    return strokes;
  }

  /** Start live clock-synced real Tanpura drone + real WSOLA Tabla loop at optional song offset. */
  async start(offsetSec = 0, playDurationSec = 3600) {
    await this.resumeContext();
    this.stop();
    this.isRunning = true;

    const now = this.ctx.currentTime + 0.03;
    this._applyGains();
    this._applyFirstStringTone();

    const tVol = this.params.tanpuraOn ? this.params.tanpuraVol / 100 : 0;
    const bVol = this.params.tablaOn ? this.params.tablaVol / 100 : 0;
    scheduleCueEnvelope(
      this.tanpuraGainNode.gain,
      tVol,
      now,
      offsetSec,
      playDurationSec,
      this.params.tanpuraCueInSec,
      this.params.tanpuraCueOutSec
    );
    scheduleCueEnvelope(
      this.tablaGainNode.gain,
      bVol,
      now,
      offsetSec,
      playDurationSec,
      this.params.tablaCueInSec,
      this.params.tablaCueOutSec
    );

    // 1. Start looping real Tanpura MP3 for selected Sa
    if (this.params.tanpuraOn) {
      const tanpuraBuf = this.buffers.get(`tanpura-${this.params.sa}`);
      if (tanpuraBuf) {
        const src = this.ctx.createBufferSource();
        src.buffer = tanpuraBuf;
        src.loop = true;
        src.playbackRate.setValueAtTime(getCentsRatio(this.params.cents), now);
        src.connect(this.tanpuraGainNode);
        const startOffset = offsetSec > 0 ? (offsetSec % tanpuraBuf.duration) : 0;
        src.start(now, startOffset);
        this.tanpuraSource = src;
      }
    }

    // 2. Start WSOLA time-stretched real Tabla loop + expressive WAV fills + beat ticks
    const taalKey = this.params.taal || 'Teentaal';
    const taalId = taalKey.toLowerCase();
    const pattern = TAAL_PATTERNS[taalKey] || TAAL_PATTERNS.Teentaal;
    const beatDur = 60 / clamp(this.params.bpm || 96, 40, 240);

    if (this.params.tablaOn) {
      this.tablaBus = buildTablaAcousticBus(this.ctx, this.tablaGainNode);
      this.openDayanVoices = [];

      const loopBuf = this._getStretchedTablaLoop(this.ctx, taalId, this.params.bpm);
      if (loopBuf) {
        const lSrc = this.ctx.createBufferSource();
        lSrc.buffer = loopBuf;
        lSrc.loop = true;
        lSrc.playbackRate.setValueAtTime(this._getLoopPitchRate(taalId), now);
        lSrc.connect(this.tablaBus.input);
        const loopOffset = offsetSec > 0 ? (offsetSec % loopBuf.duration) : 0;
        lSrc.start(now, loopOffset);
        this.tablaLoopSource = lSrc;
      }
    }

    const totalBeatsElapsed = Math.floor(Math.max(0, offsetSec) / beatDur);
    const beatRemainder = Math.max(0, offsetSec) - totalBeatsElapsed * beatDur;
    this.beatStep = totalBeatsElapsed;
    this.nextBeatTime = now + (beatRemainder > 0.005 ? beatDur - beatRemainder : 0);

    const metroDur = 60 / clamp(this.params.metroBpm || 100, 40, 240);
    const totalMetroElapsed = Math.floor(Math.max(0, offsetSec) / metroDur);
    const metroRemainder = Math.max(0, offsetSec) - totalMetroElapsed * metroDur;
    this.metroStep = totalMetroElapsed;
    this.nextMetroTime = now + (metroRemainder > 0.005 ? metroDur - metroRemainder : 0);

    const tick = () => {
      this._scheduleTablaAhead(taalKey, taalId, pattern);
      this._scheduleMetronomeAhead();
    };
    this.schedulerId = window.setInterval(tick, 25);
    tick();
  }

  stop() {
    this.isRunning = false;
    if (this.schedulerId !== null) {
      clearInterval(this.schedulerId);
      this.schedulerId = null;
    }
    this.uiTimers.forEach((id) => clearTimeout(id));
    this.uiTimers.clear();
    if (this.tanpuraSource) {
      try { this.tanpuraSource.stop(); this.tanpuraSource.disconnect(); } catch {}
      this.tanpuraSource = null;
    }
    if (this.tablaLoopSource) {
      try { this.tablaLoopSource.stop(); this.tablaLoopSource.disconnect(); } catch {}
      this.tablaLoopSource = null;
    }
    this.tablaBus = null;
    this.openDayanVoices = [];
  }

  _scheduleTablaAhead(taalKey, taalId, pattern) {
    if (!this.isRunning || !this.ctx) return;
    const lookahead = this.ctx.currentTime + 0.12;
    const bpmNow = clamp(this.params.bpm || 96, 40, 240);
    const beatSec = 60 / bpmNow;
    const usingLoop = Boolean(this.tablaLoopSource);
    const tablaStrokes = this._getTablaStrokeMap(this.buffers);

    while (this.nextBeatTime < lookahead) {
      const cycleNum = Math.floor(this.beatStep / pattern.length);
      const matra = this.beatStep % pattern.length;
      const bol = pattern[matra];
      const feel = getMatraFeel(taalId, matra, beatSec, this._liveRng, bpmNow);

      if (this.params.tablaOn && this.tablaBus && this.params.tablaVol > 0) {
        const strokeOpts = {
          noteName: this.params.sa,
          cents: this.params.cents,
          isAccent: feel.isAccent,
          isDrut: feel.isDrut,
          tablaBuffers: tablaStrokes,
          openDayanVoices: this.openDayanVoices,
          rng: this._liveRng,
        };

        if (usingLoop) {
          scheduleVariationFill(this.ctx, this.tablaBus.input, this.nextBeatTime, beatSec, strokeOpts, cycleNum, matra, pattern.length);
        } else if (Array.isArray(bol)) {
          const subDur = beatSec / bol.length;
          bol.forEach((subStroke, si) => {
            const subVel = si === 0 ? feel.baseVel * 0.72 : feel.baseVel * (0.45 + 0.18 * (si % 2));
            const t = Math.max(this.ctx.currentTime + 0.002, this.nextBeatTime + feel.offsetSec + si * subDur);
            playExpressiveStroke(this.ctx, this.tablaBus.input, t, subStroke, subVel, strokeOpts);
          });
        } else {
          const t = Math.max(this.ctx.currentTime + 0.002, this.nextBeatTime + feel.offsetSec);
          playExpressiveStroke(this.ctx, this.tablaBus.input, t, bol, feel.baseVel, strokeOpts);
        }
      }

      if (this.onBeatCallback) {
        const delayMs = Math.max(0, (this.nextBeatTime - this.ctx.currentTime) * 1000);
        const beatNum = matra + 1;
        const tid = window.setTimeout(() => {
          this.uiTimers.delete(tid);
          if (this.isRunning && this.onBeatCallback) {
            this.onBeatCallback(beatNum, feel.isSam, pattern.length);
          }
        }, delayMs);
        this.uiTimers.add(tid);
      }

      this.beatStep += 1;
      this.nextBeatTime += beatSec;
    }
  }

  _scheduleMetronomeAhead() {
    if (!this.isRunning || !this.ctx || !this.params.metroOn) return;
    const lookahead = this.ctx.currentTime + 0.12;
    const metroDur = 60 / clamp(this.params.metroBpm || 100, 40, 240);
    const beatsPerBar = clamp(this.params.metroBeatsPerBar || 4, 2, 8);

    while (this.nextMetroTime < lookahead) {
      const beatNum = (this.metroStep % beatsPerBar) + 1;
      const isBeatOne = beatNum === 1;

      if (!this.metroSpeakerSafe && this.metroGainNode && this.params.metroVol > 0) {
        scheduleMetronomeClick(this.ctx, this.metroGainNode, this.nextMetroTime, isBeatOne);
      }

      const delayMs = Math.max(0, (this.nextMetroTime - this.ctx.currentTime) * 1000);
      const safeNow = this.metroSpeakerSafe;
      const tid = window.setTimeout(() => {
        this.uiTimers.delete(tid);
        if (!this.isRunning) return;
        if (safeNow) triggerHapticTap(isBeatOne);
        this.onMetroBeatCallback?.(beatNum, isBeatOne, beatsPerBar, safeNow);
      }, delayMs);
      this.uiTimers.add(tid);

      this.metroStep += 1;
      this.nextMetroTime += metroDur;
    }
  }

  /**
   * Render real Tanpura + WSOLA Tabla audio into OfflineAudioContext for 24-bit WAV / 320 kbps MP3 export.
   */
  async renderOffline(offlineCtx, durationSec, takeMeta = this.params, destinationNode = offlineCtx.destination, offsetSec = 0) {
    if (!offlineCtx || durationSec <= 0) return;
    const p = { ...this.params, ...takeMeta };
    const decoded = (this.buffers.size === Object.keys(SAMPLE_MANIFEST).length &&
      this.ctx?.sampleRate === offlineCtx.sampleRate)
      ? this.buffers
      : await this.loadSamples(offlineCtx);

    const bus = createAccompanimentBus(offlineCtx, destinationNode);

    // 1. Offline Tanpura stem (with 30 ms timeline cue ramps)
    if (p.tanpuraOn && p.tanpuraVol > 0) {
      const tanpuraBuf = decoded.get(`tanpura-${p.sa}`);
      if (tanpuraBuf) {
        const tGain = offlineCtx.createGain();
        scheduleCueEnvelope(
          tGain.gain,
          p.tanpuraVol / 100,
          0,
          offsetSec,
          durationSec,
          p.tanpuraCueInSec,
          p.tanpuraCueOutSec
        );
        const tFilter = offlineCtx.createBiquadFilter();
        tFilter.type = 'peaking';
        tFilter.Q.value = 3.0;
        this._applyFirstStringTone(tFilter, p, offlineCtx);
        tGain.connect(tFilter);
        tFilter.connect(bus.input);

        const src = offlineCtx.createBufferSource();
        src.buffer = tanpuraBuf;
        src.loop = true;
        src.playbackRate.setValueAtTime(getCentsRatio(p.cents), 0);
        src.connect(tGain);
        src.start(0, offsetSec > 0 ? (offsetSec % tanpuraBuf.duration) : 0);
        src.stop(durationSec);
      }
    }

    // 2. Offline Tabla stem (WSOLA real loop + expressive fills + 30 ms timeline cue ramps)
    if (p.tablaOn && p.tablaVol > 0) {
      const bGain = offlineCtx.createGain();
      scheduleCueEnvelope(
        bGain.gain,
        p.tablaVol / 100,
        0,
        offsetSec,
        durationSec,
        p.tablaCueInSec,
        p.tablaCueOutSec
      );
      bGain.connect(bus.input);
      const tBus = buildTablaAcousticBus(offlineCtx, bGain);
      const tablaStrokes = this._getTablaStrokeMap(decoded);

      const taalKey = p.taal || 'Teentaal';
      const taalId = taalKey.toLowerCase();
      const pattern = TAAL_PATTERNS[taalKey] || TAAL_PATTERNS.Teentaal;
      const bpmNow = clamp(p.bpm || 96, 40, 240);
      const beatSec = 60 / bpmNow;

      const loopBuf = this._getStretchedTablaLoop(offlineCtx, taalId, bpmNow, decoded);
      if (loopBuf) {
        const lSrc = offlineCtx.createBufferSource();
        lSrc.buffer = loopBuf;
        lSrc.loop = true;
        lSrc.playbackRate.setValueAtTime(this._getLoopPitchRate(taalId, p.sa, p.cents), 0);
        lSrc.connect(tBus.input);
        lSrc.start(0, offsetSec > 0 ? (offsetSec % loopBuf.duration) : 0);
        lSrc.stop(durationSec);
      }

      const rng = mulberry32(0x7AB1A999);
      const openVoices = [];
      const firstBeat = Math.floor(Math.max(0, offsetSec) / beatSec);
      const remainder = Math.max(0, offsetSec) - firstBeat * beatSec;
      let t = remainder > 0.005 ? beatSec - remainder : 0;
      let step = firstBeat;

      while (t < durationSec - 0.01) {
        const cycleNum = Math.floor(step / pattern.length);
        const matra = step % pattern.length;
        const bol = pattern[matra];
        const feel = getMatraFeel(taalId, matra, beatSec, rng, bpmNow);
        const strokeOpts = {
          noteName: p.sa,
          cents: p.cents,
          isAccent: feel.isAccent,
          isDrut: feel.isDrut,
          tablaBuffers: tablaStrokes,
          openDayanVoices: openVoices,
          rng,
        };

        if (loopBuf) {
          if (t < durationSec - 0.05) {
            scheduleVariationFill(offlineCtx, tBus.input, t, beatSec, strokeOpts, cycleNum, matra, pattern.length);
          }
        } else if (Array.isArray(bol)) {
          const subDur = beatSec / bol.length;
          bol.forEach((subStroke, si) => {
            const st = Math.max(0, t + feel.offsetSec + si * subDur);
            if (st < durationSec) {
              const subVel = si === 0 ? feel.baseVel * 0.72 : feel.baseVel * (0.45 + 0.18 * (si % 2));
              playExpressiveStroke(offlineCtx, tBus.input, st, subStroke, subVel, strokeOpts);
            }
          });
        } else {
          const st = Math.max(0, t + feel.offsetSec);
          if (st < durationSec) {
            playExpressiveStroke(offlineCtx, tBus.input, st, bol, feel.baseVel, strokeOpts);
          }
        }
        t += beatSec;
        step += 1;
      }
    }

    // 3. Offline Metronome stem (always audible in master mixdown when enabled, even if speaker-safe during recording)
    if (p.metroOn && p.metroVol > 0) {
      const mGain = offlineCtx.createGain();
      mGain.gain.setValueAtTime(p.metroVol / 100, 0);
      mGain.connect(bus.input);

      const metroDur = 60 / clamp(p.metroBpm || 100, 40, 240);
      const beatsPerBar = clamp(p.metroBeatsPerBar || 4, 2, 8);
      const firstBeat = Math.floor(Math.max(0, offsetSec) / metroDur);
      const remainder = Math.max(0, offsetSec) - firstBeat * metroDur;
      let t = remainder > 0.005 ? metroDur - remainder : 0;
      let step = firstBeat;

      while (t < durationSec - 0.01) {
        const beatNum = (step % beatsPerBar) + 1;
        scheduleMetronomeClick(offlineCtx, mGain, t, beatNum === 1);
        t += metroDur;
        step += 1;
      }
    }
  }
}
