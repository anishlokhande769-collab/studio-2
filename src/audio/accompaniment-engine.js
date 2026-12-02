// Sample-Based Just-Intonation Tanpura + 6-Taal Tabla Engine with Warm Speaker EQ

export const SA_NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const REF_SA_HZ = 261.6256; // C4 reference pitch of bundled WAV samples

export const FIRST_STRING_RATIOS = {
  Pa: 0.75,
  Ma: 2 / 3,
  Ni: 15 / 16,
  Sa: 1.0,
};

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

export const SAMPLE_MANIFEST = {
  'tanpura-pa': 'assets/samples/tanpura-pa.wav',
  'tanpura-ma': 'assets/samples/tanpura-ma.wav',
  'tanpura-ni': 'assets/samples/tanpura-ni.wav',
  'tanpura-sa-mid': 'assets/samples/tanpura-sa-mid.wav',
  'tanpura-sa-low': 'assets/samples/tanpura-sa-low.wav',
  'bol-na': 'assets/samples/bol-na.wav',
  'bol-tin': 'assets/samples/bol-tin.wav',
  'bol-tun': 'assets/samples/bol-tun.wav',
  'bol-ge': 'assets/samples/bol-ge.wav',
  'bol-dha': 'assets/samples/bol-dha.wav',
  'bol-dhin': 'assets/samples/bol-dhin.wav',
  'bol-ti': 'assets/samples/bol-ti.wav',
  'bol-te': 'assets/samples/bol-te.wav',
  'bol-kat': 'assets/samples/bol-kat.wav',
};

const BOL_TO_SAMPLE_KEY = {
  Dha: 'bol-dha',
  Dhin: 'bol-dhin',
  Dhi: 'bol-dhin',
  Na: 'bol-na',
  Ta: 'bol-na',
  Tin: 'bol-tin',
  Tun: 'bol-tun',
  Tu: 'bol-tun',
  Ge: 'bol-ge',
  Ghe: 'bol-ge',
  Ti: 'bol-ti',
  Te: 'bol-te',
  Ra: 'bol-te',
  Ki: 'bol-te',
  Ka: 'bol-kat',
  Ke: 'bol-kat',
  Kat: 'bol-kat',
};

const STRING_TO_SAMPLE_KEY = {
  Pa: 'tanpura-pa',
  Ma: 'tanpura-ma',
  Ni: 'tanpura-ni',
  Sa: 'tanpura-sa-mid',
};

/** Compute middle-octave Sa frequency in Hz from note name and [-50, +50] cents. */
export function getSaFrequency(noteName = 'C#', cents = 0) {
  const idx = Math.max(0, SA_NOTES.indexOf(noteName));
  const semitoneFromA4 = idx - 9;
  const baseHz = 440 * Math.pow(2, semitoneFromA4 / 12);
  return baseHz * Math.pow(2, cents / 1200);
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
  masterGain.gain.value = 0.9;

  highShelf.connect(lowPass);
  lowPass.connect(safetyLimiter);
  safetyLimiter.connect(masterGain);
  masterGain.connect(destination);

  return { input: highShelf, masterGain };
}

function scheduleBufferPlay(ctx, targetNode, buffer, when, playbackRate = 1.0, gainScale = 1.0, maxDuration = null) {
  if (!buffer) return;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.setValueAtTime(playbackRate, when);

  const g = ctx.createGain();
  g.gain.setValueAtTime(gainScale, when);
  src.connect(g);
  g.connect(targetNode);

  if (maxDuration !== null && maxDuration > 0) {
    src.start(when, 0, maxDuration);
  } else {
    src.start(when);
  }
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
    this.tanpuraGainNode = null;
    this.tablaGainNode = null;

    this.rawBytes = new Map();
    this.buffers = new Map();
    this._fetchPromise = null;
    this._decodePromise = null;

    this.isRunning = false;
    this.schedulerId = null;
    this.nextTanpuraTime = 0;
    this.tanpuraStep = 0;
    this.nextBeatTime = 0;
    this.beatStep = 0;
    this.onBeatCallback = null;
  }

  /** Pre-fetch WAV bytes cleanly so decoding is instant when AudioContext starts. */
  preloadRawSamples() {
    if (!this._fetchPromise) {
      this._fetchPromise = Promise.all(
        Object.entries(SAMPLE_MANIFEST).map(async ([key, url]) => {
          const res = await fetch(url);
          if (!res.ok) throw new Error(`Failed to load sample ${url} (${res.status})`);
          this.rawBytes.set(key, await res.arrayBuffer());
        })
      );
    }
    return this._fetchPromise;
  }

  /** Ensure AudioContext, gain nodes, and speaker-EQ bus exist. */
  ensureContext(existingCtx = null, destination = null) {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = existingCtx || new AudioCtx({ sampleRate: 48000 });
      this.bus = createAccompanimentBus(this.ctx, destination || this.ctx.destination);

      this.tanpuraGainNode = this.ctx.createGain();
      this.tablaGainNode = this.ctx.createGain();
      this.tanpuraGainNode.connect(this.bus.input);
      this.tablaGainNode.connect(this.bus.input);

      this._applyGains();
    }
    return this.ctx;
  }

  /** Load and decode all 14 WAV buffers for the active (or provided) AudioContext. */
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

  getParams() {
    return { ...this.params };
  }

  /** Instantaneous Tanpura volume update via setTargetAtTime(..., 0.015). */
  setTanpuraVolume(vol) {
    const clamped = Math.max(0, Math.min(100, Number(vol)));
    this.params.tanpuraVol = clamped;
    if (this.ctx && this.tanpuraGainNode) {
      const gain = this.params.tanpuraOn ? (clamped / 100) * 0.92 : 0;
      this.tanpuraGainNode.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.015);
    }
  }

  /** Instantaneous Tabla volume update via setTargetAtTime(..., 0.015). */
  setTablaVolume(vol) {
    const clamped = Math.max(0, Math.min(100, Number(vol)));
    this.params.tablaVol = clamped;
    if (this.ctx && this.tablaGainNode) {
      const gain = this.params.tablaOn ? (clamped / 100) * 0.95 : 0;
      this.tablaGainNode.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.015);
    }
  }

  updateParams(patch) {
    Object.assign(this.params, patch);
    this._applyGains();
  }

  _applyGains() {
    if (!this.ctx || !this.tanpuraGainNode || !this.tablaGainNode) return;
    const now = this.ctx.currentTime;
    const tVol = this.params.tanpuraOn ? (this.params.tanpuraVol / 100) * 0.92 : 0;
    const bVol = this.params.tablaOn ? (this.params.tablaVol / 100) * 0.95 : 0;
    this.tanpuraGainNode.gain.setTargetAtTime(tVol, now, 0.015);
    this.tablaGainNode.gain.setTargetAtTime(bVol, now, 0.015);
  }

  _getPitchRatio(params = this.params) {
    return getSaFrequency(params.sa, params.cents) / REF_SA_HZ;
  }

  /** Start live clock-synced sample Tanpura + Tabla loop at an optional song offset (seconds). */
  async start(offsetSec = 0) {
    await this.resumeContext();
    this.stop();
    this.isRunning = true;

    const now = this.ctx.currentTime + 0.04;
    const beatDur = 60 / Math.max(40, this.params.bpm);
    const pattern = TAAL_PATTERNS[this.params.taal] || TAAL_PATTERNS.Teentaal;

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
    if (!this.isRunning || !this.ctx || this.buffers.size === 0) return;
    const lookahead = this.ctx.currentTime + 0.14;
    const pitchRate = this._getPitchRatio(this.params);
    const stringKeys = [
      STRING_TO_SAMPLE_KEY[this.params.string] || 'tanpura-pa',
      'tanpura-sa-mid',
      'tanpura-sa-mid',
      'tanpura-sa-low',
    ];
    const pluckInterval = 0.95;

    while (this.nextTanpuraTime < lookahead) {
      if (this.params.tanpuraOn && this.params.tanpuraVol > 0) {
        const step = this.tanpuraStep % 4;
        const rate = step === 2 ? pitchRate * 1.00045 : pitchRate;
        const buf = this.buffers.get(stringKeys[step]);
        scheduleBufferPlay(
          this.ctx,
          this.tanpuraGainNode,
          buf,
          this.nextTanpuraTime,
          rate,
          step === 3 ? 0.85 : 0.72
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
      const accent = isSam ? 1.05 : 0.88;

      if (this.params.tablaOn && this.params.tablaVol > 0) {
        if (Array.isArray(entry)) {
          const subDur = beatDur / entry.length;
          entry.forEach((subBol, subIdx) => {
            const buf = this.buffers.get(BOL_TO_SAMPLE_KEY[subBol] || 'bol-te');
            scheduleBufferPlay(
              this.ctx,
              this.tablaGainNode,
              buf,
              this.nextBeatTime + subIdx * subDur,
              pitchRate,
              (isSam && subIdx === 0 ? 1.0 : 0.82)
            );
          });
        } else {
          const buf = this.buffers.get(BOL_TO_SAMPLE_KEY[entry] || 'bol-te');
          scheduleBufferPlay(this.ctx, this.tablaGainNode, buf, this.nextBeatTime, pitchRate, accent);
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

  /**
   * Render Tanpura + Tabla samples into an OfflineAudioContext using the decoded buffers
   * and post-recording Tanpura/Tabla volume metadata.
   */
  async renderOffline(offlineCtx, durationSec, takeMeta = this.params, destinationNode = offlineCtx.destination, offsetSec = 0) {
    const p = { ...this.params, ...takeMeta };
    const decodedBuffers = this.buffers.size === Object.keys(SAMPLE_MANIFEST).length &&
      this.ctx?.sampleRate === offlineCtx.sampleRate
      ? this.buffers
      : await this.loadSamples(offlineCtx);

    const bus = createAccompanimentBus(offlineCtx, destinationNode);
    const tGain = offlineCtx.createGain();
    const bGain = offlineCtx.createGain();
    tGain.gain.value = p.tanpuraOn ? (p.tanpuraVol / 100) * 0.92 : 0;
    bGain.gain.value = p.tablaOn ? (p.tablaVol / 100) * 0.95 : 0;
    tGain.connect(bus.input);
    bGain.connect(bus.input);

    const pitchRate = this._getPitchRatio(p);
    const stringKeys = [
      STRING_TO_SAMPLE_KEY[p.string] || 'tanpura-pa',
      'tanpura-sa-mid',
      'tanpura-sa-mid',
      'tanpura-sa-low',
    ];
    const pluckInterval = 0.95;

    if (p.tanpuraOn && p.tanpuraVol > 0) {
      let step = Math.floor(Math.max(0, offsetSec) / pluckInterval) % 4;
      for (let t = 0; t < durationSec; t += pluckInterval) {
        const rate = step === 2 ? pitchRate * 1.00045 : pitchRate;
        const buf = decodedBuffers.get(stringKeys[step]);
        scheduleBufferPlay(
          offlineCtx,
          tGain,
          buf,
          t,
          rate,
          step === 3 ? 0.85 : 0.72,
          Math.max(0.05, durationSec - t)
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
            const subTime = t + sIdx * subDur;
            if (subTime < durationSec) {
              const buf = decodedBuffers.get(BOL_TO_SAMPLE_KEY[subBol] || 'bol-te');
              scheduleBufferPlay(
                offlineCtx,
                bGain,
                buf,
                subTime,
                pitchRate,
                isSam && sIdx === 0 ? 1.0 : 0.82,
                Math.max(0.02, durationSec - subTime)
              );
            }
          });
        } else {
          const buf = decodedBuffers.get(BOL_TO_SAMPLE_KEY[entry] || 'bol-te');
          scheduleBufferPlay(
            offlineCtx,
            bGain,
            buf,
            t,
            pitchRate,
            isSam ? 1.05 : 0.88,
            Math.max(0.02, durationSec - t)
          );
        }
        step = (step + 1) % pattern.length;
        t += beatDur;
      }
    }
  }
}
