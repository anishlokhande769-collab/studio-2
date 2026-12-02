// Pure Just-Intonation Tanpura + 6-Taal Tabla Engine with Warm Speaker EQ

export const SA_NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const FIRST_STRING_RATIOS = {
  Pa: 0.75,      // Mandra Pancham (3/2 * 1/2)
  Ma: 2 / 3,     // Mandra Shuddha Madhyam (4/3 * 1/2)
  Ni: 15 / 16,   // Mandra Shuddha Nishad (15/8 * 1/2)
  Sa: 1.0,       // Madhya Shadaj
};

// Authentic bol cycles per Taal (supports sub-beat arrays like ['Ti','Ra','Ki','Ta'])
export const TAAL_PATTERNS = {
  Teentaal: [
    'Dha', 'Dhin', 'Dhin', 'Dha',
    'Dha', 'Dhin', 'Dhin', 'Dha',
    'Dha', 'Tin', 'Tin', 'Ta',
    'Ta', 'Dhin', 'Dhin', 'Dha',
  ],
  Jhaptaal: [
    'Dhi', 'Na',
    'Dhi', 'Dhi', 'Na',
    'Ti', 'Na',
    'Dhi', 'Dhi', 'Na',
  ],
  Ektaal: [
    'Dhin', 'Dhin',
    ['Dha', 'Ge'], ['Ti', 'Ra', 'Ki', 'Ta'],
    'Tu', 'Na',
    'Ka', 'Ta',
    ['Dha', 'Ge'], ['Ti', 'Ra', 'Ki', 'Ta'],
    'Dhi', 'Na',
  ],
  Rupak: [
    'Tin', 'Tin', 'Na',
    'Dhi', 'Na',
    'Dhi', 'Na',
  ],
  Dadra: [
    'Dha', 'Dhin', 'Na',
    'Dha', 'Tun', 'Na',
  ],
  Keherwa: [
    'Dha', 'Ge', 'Na', 'Ti',
    'Na', 'Ka', 'Dhin', 'Na',
  ],
};

/** Compute middle-octave Sa frequency in Hz from note name and [-50, +50] cents. */
export function getSaFrequency(noteName = 'C#', cents = 0) {
  const idx = Math.max(0, SA_NOTES.indexOf(noteName));
  // C4 = 261.6256 Hz keeps Tanpura + Tabla clearly audible on phone speakers and headphones
  const semitoneFromA4 = idx - 9;
  const baseHz = 440 * Math.pow(2, semitoneFromA4 / 12);
  return baseHz * Math.pow(2, cents / 1200);
}

/** Build a rich jawari-like harmonic waveform for Tanpura strings. */
function createTanpuraWave(ctx) {
  const harmonics = 18;
  const real = new Float32Array(harmonics);
  const imag = new Float32Array(harmonics);
  for (let n = 1; n < harmonics; n += 1) {
    // Rich odd/even overtone taper inspired by curved bridge (jawari) bloom
    imag[n] = (1 / Math.pow(n, 0.85)) * (n % 2 === 0 ? 0.72 : 1.0);
  }
  return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
}

/** Build speaker-friendly accompaniment bus: 3.4 kHz -5.5 dB high-shelf + 7.5 kHz low-pass. */
export function createAccompanimentBus(ctx, destination) {
  const highShelf = ctx.createBiquadFilter();
  highShelf.type = 'highshelf';
  highShelf.frequency.value = 3400;
  highShelf.gain.value = -5.5;

  const lowPass = ctx.createBiquadFilter();
  lowPass.type = 'lowpass';
  lowPass.frequency.value = 7500;
  lowPass.Q.value = 0.707;

  const safetyLimiter = ctx.createDynamicsCompressor();
  safetyLimiter.threshold.value = -6;
  safetyLimiter.knee.value = 8;
  safetyLimiter.ratio.value = 4;
  safetyLimiter.attack.value = 0.004;
  safetyLimiter.release.value = 0.12;

  const masterGain = ctx.createGain();
  masterGain.gain.value = 0.88;

  highShelf.connect(lowPass);
  lowPass.connect(safetyLimiter);
  safetyLimiter.connect(masterGain);
  masterGain.connect(destination);

  return { input: highShelf, masterGain };
}

/** Schedule a single Tanpura string pluck at exact AudioContext time. */
function scheduleTanpuraPluck(ctx, targetNode, wave, freqHz, when, durationSec = 5.0, level = 0.24) {
  const osc = ctx.createOscillator();
  osc.setPeriodicWave(wave);
  osc.frequency.setValueAtTime(freqHz, when);

  // Subtle jawari brightness bloom shortly after pluck
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.Q.value = 1.6;
  filter.frequency.setValueAtTime(Math.max(550, freqHz * 2.2), when);
  filter.frequency.exponentialRampToValueAtTime(Math.max(1400, freqHz * 6.5), when + 0.45);
  filter.frequency.exponentialRampToValueAtTime(Math.max(700, freqHz * 2.6), when + durationSec * 0.9);

  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, when);
  env.gain.linearRampToValueAtTime(level, when + 0.075);
  env.gain.exponentialRampToValueAtTime(level * 0.42, when + 1.4);
  env.gain.exponentialRampToValueAtTime(0.0001, when + durationSec);

  osc.connect(filter);
  filter.connect(env);
  env.connect(targetNode);

  osc.start(when);
  osc.stop(when + durationSec + 0.05);
}

/** Schedule an authentic Dayan/Bayan Tabla stroke pitch-synced to Sa. */
function scheduleTablaBol(ctx, targetNode, noiseBuffer, bol, saHz, when, isSam = false) {
  const accent = isSam ? 1.18 : 1.0;

  const playDayan = (open = true, gainScale = 1.0) => {
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = 'sine';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(saHz * 1.01, when);
    osc1.frequency.exponentialRampToValueAtTime(saHz, when + 0.045);
    osc2.frequency.setValueAtTime(saHz * 1.99, when);

    const g1 = ctx.createGain();
    const decay = open ? 0.36 : 0.095;
    g1.gain.setValueAtTime(0.0001, when);
    g1.gain.linearRampToValueAtTime(0.32 * accent * gainScale, when + 0.004);
    g1.gain.exponentialRampToValueAtTime(0.0001, when + decay);

    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0001, when);
    g2.gain.linearRampToValueAtTime(0.14 * accent * gainScale, when + 0.003);
    g2.gain.exponentialRampToValueAtTime(0.0001, when + decay * 0.65);

    osc1.connect(g1);
    osc2.connect(g2);
    g1.connect(targetNode);
    g2.connect(targetNode);

    osc1.start(when);
    osc2.start(when);
    osc1.stop(when + decay + 0.03);
    osc2.stop(when + decay + 0.03);

    // Crisp rim/kinar transient
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = Math.min(4800, saHz * 5.2);
    bp.Q.value = 2.0;

    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.14 * accent * gainScale, when);
    ng.gain.exponentialRampToValueAtTime(0.0001, when + 0.032);

    noise.connect(bp);
    bp.connect(ng);
    ng.connect(targetNode);
    noise.start(when);
    noise.stop(when + 0.04);
  };

  const playBayan = (open = true, gainScale = 1.0) => {
    const bassRoot = Math.max(68, Math.min(118, saHz * 0.33));
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    if (open) {
      osc.frequency.setValueAtTime(bassRoot * 1.48, when);
      osc.frequency.exponentialRampToValueAtTime(bassRoot * 0.92, when + 0.14);
      osc.frequency.linearRampToValueAtTime(bassRoot * 1.06, when + 0.28);
    } else {
      osc.frequency.setValueAtTime(bassRoot * 1.7, when);
      osc.frequency.exponentialRampToValueAtTime(bassRoot * 0.85, when + 0.05);
    }

    const g = ctx.createGain();
    const decay = open ? 0.34 : 0.075;
    g.gain.setValueAtTime(0.0001, when);
    g.gain.linearRampToValueAtTime((open ? 0.44 : 0.24) * accent * gainScale, when + 0.007);
    g.gain.exponentialRampToValueAtTime(0.0001, when + decay);

    osc.connect(g);
    g.connect(targetNode);
    osc.start(when);
    osc.stop(when + decay + 0.03);
  };

  switch (bol) {
    case 'Dha':
      playDayan(true, 1.0);
      playBayan(true, 1.0);
      break;
    case 'Dhin':
    case 'Dhi':
      playDayan(true, 0.92);
      playBayan(true, 1.05);
      break;
    case 'Na':
    case 'Ta':
      playDayan(true, 0.95);
      break;
    case 'Tin':
    case 'Tun':
    case 'Tu':
      playDayan(true, 0.85);
      break;
    case 'Ge':
    case 'Ghe':
      playBayan(true, 0.95);
      break;
    case 'Ka':
    case 'Ke':
      playBayan(false, 0.8);
      break;
    case 'Ti':
    case 'Te':
    case 'Ra':
    case 'Ki':
      playDayan(false, 0.72);
      break;
    default:
      playDayan(false, 0.65);
  }
}

function createNoiseBuffer(ctx) {
  const len = Math.floor(ctx.sampleRate * 0.08);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i += 1) {
    data[i] = Math.random() * 2 - 1;
  }
  return buf;
}

export class AccompanimentEngine {
  constructor(initialParams = {}) {
    this.params = {
      tanpuraOn: true,
      sa: 'C#',
      cents: 0,
      string: 'Pa',
      tanpuraVol: 72,
      tablaOn: true,
      taal: 'Teentaal',
      bpm: 96,
      tablaVol: 65,
      ...initialParams,
    };
    this.ctx = null;
    this.bus = null;
    this.tanpuraGain = null;
    this.tablaGain = null;
    this.tanpuraWave = null;
    this.noiseBuffer = null;

    this.isRunning = false;
    this.schedulerId = null;
    this.nextTanpuraTime = 0;
    this.tanpuraStep = 0;
    this.nextBeatTime = 0;
    this.beatStep = 0;
    this.onBeatCallback = null;
  }

  /** Ensure AudioContext and audio graph exist without blocking live playback. */
  ensureContext(existingCtx = null, destination = null) {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = existingCtx || new AudioCtx({ sampleRate: 48000 });
      this.bus = createAccompanimentBus(this.ctx, destination || this.ctx.destination);

      this.tanpuraGain = this.ctx.createGain();
      this.tablaGain = this.ctx.createGain();
      this.tanpuraGain.connect(this.bus.input);
      this.tablaGain.connect(this.bus.input);

      this.tanpuraWave = createTanpuraWave(this.ctx);
      this.noiseBuffer = createNoiseBuffer(this.ctx);
      this._applyGains();
    }
    return this.ctx;
  }

  async resumeContext() {
    this.ensureContext();
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    return this.ctx;
  }

  setOnBeat(cb) {
    this.onBeatCallback = cb;
  }

  getParams() {
    return { ...this.params };
  }

  updateParams(patch) {
    Object.assign(this.params, patch);
    this._applyGains();
  }

  _applyGains() {
    if (!this.ctx || !this.tanpuraGain || !this.tablaGain) return;
    const now = this.ctx.currentTime;
    const tVol = this.params.tanpuraOn ? (this.params.tanpuraVol / 100) * 0.9 : 0;
    const bVol = this.params.tablaOn ? (this.params.tablaVol / 100) * 0.95 : 0;
    this.tanpuraGain.gain.setTargetAtTime(tVol, now, 0.03);
    this.tablaGain.gain.setTargetAtTime(bVol, now, 0.03);
  }

  /** Start live clock-synced Tanpura + Tabla loop at an optional song offset (seconds). */
  async start(offsetSec = 0) {
    await this.resumeContext();
    this.stop();
    this.isRunning = true;

    const now = this.ctx.currentTime + 0.04;
    const beatDur = 60 / Math.max(40, this.params.bpm);
    const pattern = TAAL_PATTERNS[this.params.taal] || TAAL_PATTERNS.Teentaal;

    // Align beat index to offsetSec for synchronized post-take playback
    const totalBeatsElapsed = Math.floor(Math.max(0, offsetSec) / beatDur);
    const beatRemainder = Math.max(0, offsetSec) - totalBeatsElapsed * beatDur;
    this.beatStep = totalBeatsElapsed % pattern.length;
    this.nextBeatTime = now + (beatRemainder > 0.005 ? beatDur - beatRemainder : 0);

    const pluckInterval = 0.95;
    const totalPlucks = Math.floor(Math.max(0, offsetSec) / pluckInterval);
    this.tanpuraStep = totalPlucks % 4;
    this.nextTanpuraTime = now;

    this._applyGains();
    this.schedulerId = window.setInterval(() => this._scheduleAhead(), 25);
    this._scheduleAhead();
  }

  stop() {
    this.isRunning = false;
    if (this.schedulerId !== null) {
      clearInterval(this.schedulerId);
      this.schedulerId = null;
    }
  }

  _scheduleAhead() {
    if (!this.isRunning || !this.ctx) return;
    const lookahead = this.ctx.currentTime + 0.14;
    const saHz = getSaFrequency(this.params.sa, this.params.cents);
    const firstRatio = FIRST_STRING_RATIOS[this.params.string] ?? 0.75;
    const stringRatios = [firstRatio, 1.0, 1.0005, 0.5];
    const pluckInterval = 0.95;

    while (this.nextTanpuraTime < lookahead) {
      if (this.params.tanpuraOn && this.params.tanpuraVol > 0) {
        const ratio = stringRatios[this.tanpuraStep % 4];
        scheduleTanpuraPluck(
          this.ctx,
          this.tanpuraGain,
          this.tanpuraWave,
          saHz * ratio,
          this.nextTanpuraTime,
          4.8,
          this.tanpuraStep === 3 ? 0.27 : 0.22
        );
      }
      this.tanpuraStep = (this.tanpuraStep + 1) % 4;
      this.nextTanpuraTime += pluckInterval;
    }

    const pattern = TAAL_PATTERNS[this.params.taal] || TAAL_PATTERNS.Teentaal;
    const beatDur = 60 / Math.max(40, this.params.bpm);

    while (this.nextBeatTime < lookahead) {
      const idx = this.beatStep % pattern.length;
      const entry = pattern[idx];
      const isSam = idx === 0;

      if (this.params.tablaOn && this.params.tablaVol > 0) {
        if (Array.isArray(entry)) {
          const subDur = beatDur / entry.length;
          entry.forEach((subBol, subIdx) => {
            scheduleTablaBol(
              this.ctx,
              this.tablaGain,
              this.noiseBuffer,
              subBol,
              saHz,
              this.nextBeatTime + subIdx * subDur,
              isSam && subIdx === 0
            );
          });
        } else {
          scheduleTablaBol(
            this.ctx,
            this.tablaGain,
            this.noiseBuffer,
            entry,
            saHz,
            this.nextBeatTime,
            isSam
          );
        }
      }

      if (this.onBeatCallback) {
        const delayMs = Math.max(0, (this.nextBeatTime - this.ctx.currentTime) * 1000);
        const beatNum = idx + 1;
        window.setTimeout(() => {
          if (this.isRunning && this.onBeatCallback) {
            this.onBeatCallback(beatNum, isSam, pattern.length);
          }
        }, delayMs);
      }

      this.beatStep = (idx + 1) % pattern.length;
      this.nextBeatTime += beatDur;
    }
  }

  /** Render Tanpura + Tabla into an OfflineAudioContext for master export mixdown. */
  renderOffline(offlineCtx, destinationNode, durationSec, offsetSec = 0, meta = this.params) {
    const p = { ...this.params, ...meta };
    const bus = createAccompanimentBus(offlineCtx, destinationNode);
    const tGain = offlineCtx.createGain();
    const bGain = offlineCtx.createGain();
    tGain.gain.value = p.tanpuraOn ? (p.tanpuraVol / 100) * 0.9 : 0;
    bGain.gain.value = p.tablaOn ? (p.tablaVol / 100) * 0.95 : 0;
    tGain.connect(bus.input);
    bGain.connect(bus.input);

    const saHz = getSaFrequency(p.sa, p.cents);
    const wave = createTanpuraWave(offlineCtx);
    const noiseBuf = createNoiseBuffer(offlineCtx);
    const firstRatio = FIRST_STRING_RATIOS[p.string] ?? 0.75;
    const stringRatios = [firstRatio, 1.0, 1.0005, 0.5];
    const pluckInterval = 0.95;

    if (p.tanpuraOn && p.tanpuraVol > 0) {
      let step = Math.floor(Math.max(0, offsetSec) / pluckInterval) % 4;
      for (let t = 0; t < durationSec; t += pluckInterval) {
        scheduleTanpuraPluck(
          offlineCtx,
          tGain,
          wave,
          saHz * stringRatios[step],
          t,
          Math.min(4.8, durationSec - t + 0.4),
          step === 3 ? 0.27 : 0.22
        );
        step = (step + 1) % 4;
      }
    }

    if (p.tablaOn && p.tablaVol > 0) {
      const pattern = TAAL_PATTERNS[p.taal] || TAAL_PATTERNS.Teentaal;
      const beatDur = 60 / Math.max(40, p.bpm);
      const firstBeat = Math.floor(Math.max(0, offsetSec) / beatDur);
      const remainder = Math.max(0, offsetSec) - firstBeat * beatDur;
      let t = remainder > 0.005 ? beatDur - remainder : 0;
      let step = firstBeat % pattern.length;

      while (t < durationSec) {
        const entry = pattern[step];
        const isSam = step === 0;
        if (Array.isArray(entry)) {
          const subDur = beatDur / entry.length;
          entry.forEach((subBol, sIdx) => {
            if (t + sIdx * subDur < durationSec) {
              scheduleTablaBol(offlineCtx, bGain, noiseBuf, subBol, saHz, t + sIdx * subDur, isSam && sIdx === 0);
            }
          });
        } else {
          scheduleTablaBol(offlineCtx, bGain, noiseBuf, entry, saHz, t, isSam);
        }
        step = (step + 1) % pattern.length;
        t += beatDur;
      }
    }
  }
}
