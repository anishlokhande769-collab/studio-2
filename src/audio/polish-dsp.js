// Post-recording non-destructive DSP (Mic track only) + Synchronized Stem Playback

export const STUDIO_PRESETS = [
  'Raw Acoustic',
  'Intimate Baithak',
  'Concert Hall',
  'Crisp Bansuri',
  'Warm Classical Vocal',
];

/** In-place 1024-point Radix-2 Cooley-Tukey FFT / IFFT. */
function fftRadix2(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }

  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = (sign * 2 * Math.PI) / len;
    const wStepRe = Math.cos(angle);
    const wStepIm = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < half; j += 1) {
        const even = i + j;
        const odd = even + half;
        const tRe = re[odd] * wRe - im[odd] * wIm;
        const tIm = re[odd] * wIm + im[odd] * wRe;
        re[odd] = re[even] - tRe;
        im[odd] = im[even] - tIm;
        re[even] += tRe;
        im[even] += tIm;
        const nextRe = wRe * wStepRe - wIm * wStepIm;
        wIm = wRe * wStepIm + wIm * wStepRe;
        wRe = nextRe;
      }
    }
  }

  if (inverse) {
    const invN = 1 / n;
    for (let i = 0; i < n; i += 1) {
      re[i] *= invN;
      im[i] *= invN;
    }
  }
}

/** 2nd-order Butterworth 85 Hz High-Pass rumble filter. */
function applyHighPass85Hz(samples, sampleRate) {
  const out = new Float32Array(samples.length);
  const w0 = (2 * Math.PI * 85) / sampleRate;
  const cosW0 = Math.cos(w0);
  const alpha = Math.sin(w0) / Math.SQRT2;

  const b0 = (1 + cosW0) / 2;
  const b1 = -(1 + cosW0);
  const b2 = (1 + cosW0) / 2;
  const a0 = 1 + alpha;
  const a1 = -2 * cosW0;
  const a2 = 1 - alpha;

  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const nb2 = b2 / a0;
  const na1 = a1 / a0;
  const na2 = a2 / a0;

  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;

  for (let i = 0; i < samples.length; i += 1) {
    const x0 = samples[i];
    const y0 = nb0 * x0 + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2;
    out[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return out;
}

/**
 * One-tap Background Noise Removal:
 * 85 Hz rumble filter + adaptive STFT Wiener hiss reduction preserving Bansuri & vocal overtones.
 */
export function processNoiseRemoval(rawSamples, sampleRate = 48000) {
  if (!rawSamples || rawSamples.length === 0) return new Float32Array(0);

  const hp = applyHighPass85Hz(rawSamples, sampleRate);
  const N = 1024;
  const hop = 256;
  if (hp.length < N) return hp;

  const win = new Float32Array(N);
  for (let i = 0; i < N; i += 1) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (N - 1)));
  }

  const numFrames = Math.floor((hp.length - N) / hop) + 1;
  const frameEnergies = new Float32Array(numFrames);
  const halfBins = N / 2 + 1;

  for (let f = 0; f < numFrames; f += 1) {
    const start = f * hop;
    let e = 0;
    for (let i = 0; i < N; i += 1) {
      const s = hp[start + i] * win[i];
      e += s * s;
    }
    frameEnergies[f] = e / N;
  }

  // Estimate noise profile from quietest 15% frames (ignoring pure digital zero)
  const sorted = Array.from(frameEnergies)
    .map((e, idx) => ({ e, idx }))
    .filter((item) => item.e > 1e-11)
    .sort((a, b) => a.e - b.e);

  if (sorted.length === 0) return hp;

  const noiseFrameCount = Math.max(1, Math.min(sorted.length, Math.ceil(sorted.length * 0.15)));
  const noiseMag = new Float32Array(halfBins);
  const re = new Float32Array(N);
  const im = new Float32Array(N);

  for (let k = 0; k < noiseFrameCount; k += 1) {
    const start = sorted[k].idx * hop;
    for (let i = 0; i < N; i += 1) {
      re[i] = hp[start + i] * win[i];
      im[i] = 0;
    }
    fftRadix2(re, im, false);
    for (let b = 0; b < halfBins; b += 1) {
      noiseMag[b] += Math.hypot(re[b], im[b]);
    }
  }
  for (let b = 0; b < halfBins; b += 1) {
    noiseMag[b] /= noiseFrameCount;
  }

  // Overtone-preserving spectral subtraction + overlap-add
  const out = new Float32Array(hp.length);
  const norm = new Float32Array(hp.length);
  const prevGain = new Float32Array(halfBins).fill(1);
  const nyquist = sampleRate / 2;

  for (let f = 0; f < numFrames; f += 1) {
    const start = f * hop;
    for (let i = 0; i < N; i += 1) {
      re[i] = hp[start + i] * win[i];
      im[i] = 0;
    }
    fftRadix2(re, im, false);

    for (let b = 0; b < halfBins; b += 1) {
      const mag = Math.hypot(re[b], im[b]);
      const freq = (b / (N / 2)) * nyquist;
      // Protect Bansuri & vocal warmth below 2.2 kHz; stronger hiss cleanup above 2.2 kHz
      const overSub = freq < 2200 ? 1.15 : 1.65;
      const floor = freq < 2200 ? 0.18 : 0.12;
      const cleanMag = Math.max(mag - overSub * noiseMag[b], floor * mag);
      const targetGain = mag > 1e-8 ? cleanMag / mag : 1;
      const gain = prevGain[b] * 0.45 + targetGain * 0.55;
      prevGain[b] = gain;

      re[b] *= gain;
      im[b] *= gain;
      if (b > 0 && b < N / 2) {
        re[N - b] *= gain;
        im[N - b] *= gain;
      }
    }

    fftRadix2(re, im, true);
    for (let i = 0; i < N; i += 1) {
      const w = win[i];
      out[start + i] += re[i] * w;
      norm[start + i] += w * w;
    }
  }

  for (let i = 0; i < out.length; i += 1) {
    out[i] = norm[i] > 1e-6 ? out[i] / norm[i] : hp[i];
  }
  return out;
}

/** Deterministic stereo impulse response for Baithak / Concert Hall / Bansuri / Vocal ambience. */
function createImpulseResponse(ctx, durationSec, decay, lpFreq, preDelaySec = 0.012) {
  const sr = ctx.sampleRate;
  const len = Math.max(1, Math.floor(sr * durationSec));
  const preDelaySamples = Math.floor(sr * preDelaySec);
  const buf = ctx.createBuffer(2, len, sr);

  for (let ch = 0; ch < 2; ch += 1) {
    const data = buf.getChannelData(ch);
    let lpState = 0;
    const lpAlpha = Math.min(1, (2 * Math.PI * lpFreq) / sr);
    let seed = (ch + 1) * 7919;

    for (let i = preDelaySamples; i < len; i += 1) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const white = (seed / 0xffffffff) * 2 - 1;
      const t = (i - preDelaySamples) / (len - preDelaySamples);
      const env = Math.pow(1 - t, decay);
      lpState += lpAlpha * (white * env - lpState);
      data[i] = lpState;
    }
  }
  return buf;
}

/**
 * Shared non-destructive Mic Polish DSP chain (used by both live playback & OfflineAudioContext export).
 * Always includes: 85 Hz HPF rumble cut -> +2.5 dB @ 3.0 kHz presence shelf -> preset shaping -> -1.5 dBFS brickwall limiter.
 */
export function buildMicPolishChain(ctx, presetName, outputNode) {
  const input = ctx.createGain();
  const nodes = [input];

  const makeEq = (type, freq, gain = 0, Q = 0.707) => {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.gain.value = gain;
    f.Q.value = Q;
    nodes.push(f);
    return f;
  };

  const makeComp = (threshold, ratio, attack = 0.008, release = 0.16, knee = 10) => {
    const c = ctx.createDynamicsCompressor();
    c.threshold.value = threshold;
    c.knee.value = knee;
    c.ratio.value = ratio;
    c.attack.value = attack;
    c.release.value = release;
    nodes.push(c);
    return c;
  };

  // Studio clarity front-end: 85 Hz rumble filter + +2.5 dB presence shelf at 3.0 kHz
  const rumbleHpf = makeEq('highpass', 85, 0, 0.707);
  const clarityShelf = makeEq('highshelf', 3000, 2.5, 0.707);
  input.connect(rumbleHpf);
  rumbleHpf.connect(clarityShelf);

  // Fast anti-clip brickwall limiter at -1.5 dBFS
  const limiter = makeComp(-1.5, 20, 0.002, 0.08, 0);
  limiter.connect(outputNode);

  const addAmbience = (sourceNode, durationSec, decay, lpFreq, wetAmount, preDelay = 0.012) => {
    const dry = ctx.createGain();
    dry.gain.value = 1 - wetAmount * 0.35;
    const wet = ctx.createGain();
    wet.gain.value = wetAmount;
    const convolver = ctx.createConvolver();
    convolver.buffer = createImpulseResponse(ctx, durationSec, decay, lpFreq, preDelay);

    sourceNode.connect(dry);
    sourceNode.connect(convolver);
    convolver.connect(wet);
    dry.connect(limiter);
    wet.connect(limiter);
    nodes.push(dry, wet, convolver);
  };

  switch (presetName) {
    case 'Intimate Baithak': {
      const lowBody = makeEq('peaking', 220, 2.0, 0.9);
      const presence = makeEq('peaking', 3200, 1.5, 1.0);
      const comp = makeComp(-18, 2.4);
      clarityShelf.connect(lowBody);
      lowBody.connect(presence);
      presence.connect(comp);
      addAmbience(comp, 0.55, 2.8, 3800, 0.14, 0.008);
      break;
    }
    case 'Concert Hall': {
      const air = makeEq('highshelf', 6200, 2.0);
      const comp = makeComp(-16, 3.0);
      clarityShelf.connect(air);
      air.connect(comp);
      addAmbience(comp, 1.55, 2.2, 5200, 0.25, 0.022);
      break;
    }
    case 'Crisp Bansuri': {
      const hp = makeEq('highpass', 110, 0, 0.707);
      const breath = makeEq('peaking', 2800, 2.5, 1.1);
      const sparkle = makeEq('highshelf', 6000, 2.0);
      const comp = makeComp(-19, 2.2);
      clarityShelf.connect(hp);
      hp.connect(breath);
      breath.connect(sparkle);
      sparkle.connect(comp);
      addAmbience(comp, 0.75, 2.6, 4800, 0.12, 0.012);
      break;
    }
    case 'Warm Classical Vocal': {
      const warmth = makeEq('peaking', 165, 3.0, 0.85);
      const mudCut = makeEq('peaking', 440, -1.6, 1.1);
      const proj = makeEq('peaking', 2200, 2.2, 0.9);
      const comp = makeComp(-17, 2.8);
      clarityShelf.connect(warmth);
      warmth.connect(mudCut);
      mudCut.connect(proj);
      proj.connect(comp);
      addAmbience(comp, 0.95, 2.5, 4100, 0.16, 0.014);
      break;
    }
    case 'Raw Acoustic':
    default: {
      clarityShelf.connect(limiter);
      break;
    }
  }

  return {
    input,
    dispose() {
      nodes.forEach((n) => {
        try { n.disconnect(); } catch {}
      });
    },
  };
}

/** Compute 35 bar heights (0..100%) from a mono Float32Array for Edit & Polish waveform. */
export function computeWaveformPeaks(samples, barCount = 35) {
  if (!samples || samples.length === 0) {
    return new Array(barCount).fill(18);
  }
  const block = Math.max(1, Math.floor(samples.length / barCount));
  const peaks = [];
  let maxPeak = 0.01;
  for (let i = 0; i < barCount; i += 1) {
    const start = i * block;
    const end = Math.min(samples.length, start + block);
    let peak = 0;
    for (let j = start; j < end; j += 1) {
      const a = Math.abs(samples[j]);
      if (a > peak) peak = a;
    }
    peaks.push(peak);
    if (peak > maxPeak) maxPeak = peak;
  }
  return peaks.map((p) => Math.max(14, Math.min(96, Math.round((p / maxPeak) * 92))));
}

/** Compute signed sample offset from milliseconds (negative shifts mic earlier, e.g. -140 ms BT). */
export function computeSampleOffset(offsetMs = 0, sampleRate = 48000) {
  return Math.round((Number(offsetMs || 0) / 1000) * sampleRate);
}

/**
 * Extract [trimStartSec, trimEndSec) from micSamples aligned by offsetMs relative to accompaniment.
 * Negative offsetMs advances mic earlier (compensating Bluetooth A2DP playback delay).
 */
export function buildAlignedMicSlice(samples, trimStartSec, trimEndSec, offsetMs = 0, sampleRate = 48000) {
  const startIdx = Math.floor(trimStartSec * sampleRate);
  const endIdx = Math.max(startIdx + 1, Math.ceil(trimEndSec * sampleRate));
  const outLen = endIdx - startIdx;
  const shiftSamples = computeSampleOffset(offsetMs, sampleRate);
  if (shiftSamples === 0) {
    return samples.slice(startIdx, Math.min(samples.length, endIdx));
  }
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i += 1) {
    const srcIdx = startIdx + i - shiftSamples;
    if (srcIdx >= 0 && srcIdx < samples.length) {
      out[i] = samples[srcIdx];
    }
  }
  return out;
}

/** Live Edit & Polish playback engine coordinating polished Mic stem + synced Accompaniment stem. */
export class PolishPlayer {
  constructor(accompanimentEngine) {
    this.accompaniment = accompanimentEngine;
    this.take = null;
    this.denoisedCache = null;

    this.state = {
      noiseRemoval: true,
      preset: 'Intimate Baithak',
      trimStartPct: 0,
      trimEndPct: 100,
      micVolume: 180,
      accVolume: 85,
      micOffsetMs: 0,
    };

    this.isPlaying = false;
    this.playheadSec = 0;
    this.startedAtCtxTime = 0;
    this.startedAtOffsetSec = 0;
    this.rafId = null;

    this.micSource = null;
    this.micGain = null;
    this.polishChain = null;
    this.onProgress = null;
    this.onEnded = null;
  }

  setTake(take) {
    this.stop();
    this.take = take;
    this.denoisedCache = null;
    this.playheadSec = 0;
    this.state.trimStartPct = 0;
    this.state.trimEndPct = 100;
    this.state.micOffsetMs = 0;
  }

  getActiveMicSamples() {
    if (!this.take) return null;
    if (!this.state.noiseRemoval) return this.take.micSamples;
    if (!this.denoisedCache) {
      this.denoisedCache = processNoiseRemoval(this.take.micSamples, this.take.sampleRate);
    }
    return this.denoisedCache;
  }

  getTrimBounds() {
    const total = this.take?.durationSec || 0;
    const startSec = (this.state.trimStartPct / 100) * total;
    const endSec = (this.state.trimEndPct / 100) * total;
    return { startSec, endSec: Math.max(startSec, endSec), totalSec: total };
  }

  updateEditState(patch) {
    const prevNoise = this.state.noiseRemoval;
    const prevPreset = this.state.preset;
    const prevOffset = this.state.micOffsetMs;
    Object.assign(this.state, patch);

    if (this.micGain && this.accompaniment.ctx) {
      this.micGain.gain.setTargetAtTime(this.state.micVolume / 100, this.accompaniment.ctx.currentTime, 0.015);
    }
    if (this.accompaniment.bus && this.accompaniment.ctx) {
      this.accompaniment.bus.masterGain.gain.setTargetAtTime(
        this.state.accVolume / 100,
        this.accompaniment.ctx.currentTime,
        0.015
      );
    }

    if (this.isPlaying && (prevNoise !== this.state.noiseRemoval || prevPreset !== this.state.preset || prevOffset !== this.state.micOffsetMs)) {
      const resumeAt = this.getCurrentPlayhead();
      this.play(resumeAt);
    }
  }

  getCurrentPlayhead() {
    if (!this.isPlaying || !this.accompaniment.ctx) return this.playheadSec;
    return this.startedAtOffsetSec + (this.accompaniment.ctx.currentTime - this.startedAtCtxTime);
  }

  async play(fromSec = null) {
    if (!this.take || this.take.durationSec <= 0) return;
    const ctx = await this.accompaniment.resumeContext();
    this._stopNodesOnly();

    const { startSec, endSec } = this.getTrimBounds();
    const startAt = fromSec !== null
      ? Math.max(startSec, Math.min(endSec - 0.05, fromSec))
      : (this.playheadSec >= startSec && this.playheadSec < endSec - 0.05 ? this.playheadSec : startSec);
    const playDur = Math.max(0.05, endSec - startAt);

    const activeSamples = this.getActiveMicSamples();
    const alignedSlice = buildAlignedMicSlice(
      activeSamples,
      startAt,
      endSec,
      this.state.micOffsetMs,
      this.take.sampleRate
    );
    const buffer = ctx.createBuffer(1, alignedSlice.length, this.take.sampleRate);
    buffer.copyToChannel(alignedSlice, 0);

    this.micSource = ctx.createBufferSource();
    this.micSource.buffer = buffer;

    this.micGain = ctx.createGain();
    this.micGain.gain.value = this.state.micVolume / 100;

    this.polishChain = buildMicPolishChain(ctx, this.state.preset, ctx.destination);
    this.micSource.connect(this.micGain);
    this.micGain.connect(this.polishChain.input);

    // Sync accompaniment master balance & metadata (Edit playback always outputs metronome audio cleanly)
    this.accompaniment.setMetronomeSpeakerSafe(false);
    this.accompaniment.updateParams(this.take.accompanimentMeta);
    this.accompaniment.bus.masterGain.gain.setValueAtTime(this.state.accVolume / 100, ctx.currentTime);

    const when = ctx.currentTime + 0.04;
    this.startedAtCtxTime = when;
    this.startedAtOffsetSec = startAt;
    this.playheadSec = startAt;
    this.isPlaying = true;

    this.micSource.start(when, 0, playDur);
    await this.accompaniment.start(startAt);

    const tick = () => {
      if (!this.isPlaying) return;
      const cur = this.getCurrentPlayhead();
      if (cur >= endSec) {
        this.stop();
        this.playheadSec = startSec;
        this.onProgress?.(startSec, endSec);
        this.onEnded?.();
        return;
      }
      this.playheadSec = cur;
      this.onProgress?.(cur, endSec);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  pause() {
    if (!this.isPlaying) return;
    this.playheadSec = this.getCurrentPlayhead();
    this.stop();
  }

  seek(deltaOrAbsoluteSec, isRelative = false) {
    const { startSec, endSec } = this.getTrimBounds();
    const base = isRelative ? this.getCurrentPlayhead() + deltaOrAbsoluteSec : deltaOrAbsoluteSec;
    const clamped = Math.max(startSec, Math.min(endSec, base));
    this.playheadSec = clamped;
    this.onProgress?.(clamped, endSec);
    if (this.isPlaying) {
      this.play(clamped);
    }
  }

  stop() {
    this.isPlaying = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this._stopNodesOnly();
    this.accompaniment.stop();
    if (this.accompaniment.bus && this.accompaniment.ctx) {
      this.accompaniment.bus.masterGain.gain.setValueAtTime(0.88, this.accompaniment.ctx.currentTime);
    }
  }

  _stopNodesOnly() {
    if (this.micSource) {
      try { this.micSource.stop(); } catch {}
      try { this.micSource.disconnect(); } catch {}
      this.micSource = null;
    }
    if (this.polishChain) {
      this.polishChain.dispose();
      this.polishChain = null;
    }
    if (this.micGain) {
      try { this.micGain.disconnect(); } catch {}
      this.micGain = null;
    }
  }
}
