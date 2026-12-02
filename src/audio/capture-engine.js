// Isolated 48 kHz Mono Mic Capture Engine (unfiltered OS capture + real-time gain + auto-normalization)

const HEADSET_PATTERN = /(headphone|headset|earphone|earbud|airpod|buds|bluetooth|a2dp|hands-free|usb audio|dac)/i;
const TARGET_PEAK_LINEAR = Math.pow(10, -3.0 / 20); // -3.0 dBFS (~0.7079)
const MAX_AUTO_BOOST = Math.pow(10, 18.0 / 20);    // +18 dB cap (~7.943x)

const WORKLET_CODE = `
class StudioCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input[0] && input[0].length > 0) {
      this.port.postMessage(new Float32Array(input[0]));
    }
    return true;
  }
}
registerProcessor('studio-capture-processor', StudioCaptureProcessor);
`;

/**
 * Smart Peak/RMS Normalization targeting -3.0 dBFS peak (auto-boost capped at +18 dB
 * so silence/noise floor is not over-amplified), with soft ceiling above 0.94.
 */
export function normalizeTakeSamples(samples) {
  if (!samples || samples.length === 0) return new Float32Array(0);

  let maxAbs = 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i];
    const a = Math.abs(s);
    if (a > maxAbs) maxAbs = a;
    sumSq += s * s;
  }

  // Leave digital silence untouched
  if (maxAbs < 1e-5) {
    return new Float32Array(samples);
  }

  const rms = Math.sqrt(sumSq / samples.length);
  const peakGain = TARGET_PEAK_LINEAR / maxAbs;
  // Blend gentle RMS lift guard when transient spikes are small, still strictly capped at +18 dB
  const rmsTarget = 0.16 / Math.max(1e-4, rms);
  const gain = Math.min(MAX_AUTO_BOOST, Math.max(peakGain, Math.min(peakGain * 1.15, rmsTarget)));

  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    const scaled = samples[i] * gain;
    // Soft-clip only extreme peaks above -0.5 dBFS so target -3 dBFS stays linear
    out[i] = Math.abs(scaled) > 0.94 ? Math.tanh(scaled) : scaled;
  }
  return out;
}

export class CaptureEngine {
  constructor(accompanimentEngine) {
    this.accompaniment = accompanimentEngine;
    this.outputMode = 'headphones'; // 'headphones' | 'speaker'
    this.manualOverride = null;
    this.inputGainPct = 220; // 100%..350%

    this.state = 'idle'; // 'idle' | 'recording' | 'paused'
    this.stream = null;
    this.sourceNode = null;
    this.preFilterNode = null;
    this.inputGainNode = null;
    this.inputLimiterNode = null;
    this.captureNode = null;
    this.silentSink = null;

    this.chunks = [];
    this.totalSamples = 0;
    this.sampleRate = 48000;
    this.workletRegistered = false;

    this.onMeter = null;
    this.onRouteChange = null;
    this._deviceListenerBound = () => this.detectOutputRoute();
  }

  initDeviceWatcher() {
    if (navigator.mediaDevices?.addEventListener) {
      navigator.mediaDevices.addEventListener('devicechange', this._deviceListenerBound);
    }
    return this.detectOutputRoute();
  }

  /** Detect wired/Bluetooth headsets vs. unplugged phone speaker. */
  async detectOutputRoute() {
    if (this.manualOverride) {
      this.outputMode = this.manualOverride;
      this.onRouteChange?.(this.outputMode);
      return this.outputMode;
    }

    let detected = 'speaker';
    try {
      if (navigator.mediaDevices?.enumerateDevices) {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const hasHeadset = devices.some(
          (d) => (d.kind === 'audiooutput' || d.kind === 'audioinput') && HEADSET_PATTERN.test(d.label || '')
        );
        if (hasHeadset) {
          detected = 'headphones';
        } else if (devices.some((d) => d.kind === 'audiooutput' && !d.label)) {
          detected = 'headphones';
        }
      }
    } catch {
      detected = 'headphones';
    }

    this.outputMode = detected;
    this.onRouteChange?.(this.outputMode);
    return this.outputMode;
  }

  toggleManualOutputMode() {
    this.manualOverride = this.outputMode === 'headphones' ? 'speaker' : 'headphones';
    this.outputMode = this.manualOverride;
    this.onRouteChange?.(this.outputMode);
    return this.outputMode;
  }

  /** Set real-time mic input gain (100% to 350% -> 1.0x to 3.5x). */
  setInputGain(pct) {
    const clamped = Math.max(100, Math.min(350, Number(pct)));
    this.inputGainPct = clamped;
    if (this.inputGainNode && this.accompaniment.ctx) {
      this.inputGainNode.gain.setTargetAtTime(clamped / 100, this.accompaniment.ctx.currentTime, 0.015);
    }
  }

  /** Always disable OS voice-call filtering (AEC/NS/AGC) so sustained Bansuri & vocal tails survive. */
  getAudioConstraints() {
    return {
      audio: {
        channelCount: 1,
        sampleRate: { ideal: 48000 },
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    };
  }

  async startRecording() {
    if (this.state === 'recording') return;

    const ctx = await this.accompaniment.resumeContext();
    this.sampleRate = ctx.sampleRate || 48000;

    if (this.state === 'idle') {
      this.chunks = [];
      this.totalSamples = 0;
    }

    if (!this.stream) {
      this.stream = await navigator.mediaDevices.getUserMedia(this.getAudioConstraints());
      if (!this.manualOverride) {
        await this.detectOutputRoute();
      }
      await this._attachMicGraph(ctx);
    }

    this.state = 'recording';
    const elapsedSec = this.totalSamples / this.sampleRate;
    await this.accompaniment.start(elapsedSec);
  }

  pauseRecording() {
    if (this.state !== 'recording') return;
    this.state = 'paused';
    this.accompaniment.stop();
  }

  discardTake() {
    this.state = 'idle';
    this.accompaniment.stop();
    this._teardownMicGraph();
    this.chunks = [];
    this.totalSamples = 0;
  }

  /** Finalize isolated, auto-normalized mic buffer + editable accompaniment metadata snapshot. */
  finalizeTake() {
    if (this.state === 'recording') {
      this.pauseRecording();
    }
    this._teardownMicGraph();

    const rawSamples = new Float32Array(this.totalSamples);
    let offset = 0;
    for (const chunk of this.chunks) {
      rawSamples.set(chunk, offset);
      offset += chunk.length;
    }

    const micSamples = normalizeTakeSamples(rawSamples);
    const durationSec = micSamples.length / this.sampleRate;
    this.state = 'idle';
    this.chunks = [];
    this.totalSamples = 0;

    const acc = this.accompaniment.getParams();
    return {
      id: `take-${Date.now()}`,
      title: `Take 01 • ${acc.sa} ${acc.taal}`,
      createdAt: new Date().toISOString(),
      sampleRate: this.sampleRate,
      micSamples,
      durationSec,
      outputMode: this.outputMode,
      accompanimentMeta: { ...acc },
    };
  }

  getElapsedSeconds() {
    return this.totalSamples / (this.sampleRate || 48000);
  }

  async _attachMicGraph(ctx) {
    this.sourceNode = ctx.createMediaStreamSource(this.stream);
    this.silentSink = ctx.createGain();
    this.silentSink.gain.value = 0;
    this.silentSink.connect(ctx.destination);

    let head = this.sourceNode;
    if (this.outputMode === 'speaker') {
      this.preFilterNode = ctx.createBiquadFilter();
      this.preFilterNode.type = 'highpass';
      this.preFilterNode.frequency.value = 75;
      head.connect(this.preFilterNode);
      head = this.preFilterNode;
    }

    this.inputGainNode = ctx.createGain();
    this.inputGainNode.gain.value = this.inputGainPct / 100;

    this.inputLimiterNode = ctx.createDynamicsCompressor();
    this.inputLimiterNode.threshold.value = -1.5;
    this.inputLimiterNode.knee.value = 0;
    this.inputLimiterNode.ratio.value = 16;
    this.inputLimiterNode.attack.value = 0.002;
    this.inputLimiterNode.release.value = 0.08;

    head.connect(this.inputGainNode);
    this.inputGainNode.connect(this.inputLimiterNode);
    const tailNode = this.inputLimiterNode;

    if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      if (!this.workletRegistered) {
        const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
        const url = URL.createObjectURL(blob);
        try {
          await ctx.audioWorklet.addModule(url);
          this.workletRegistered = true;
        } finally {
          URL.revokeObjectURL(url);
        }
      }
      const workletNode = new AudioWorkletNode(ctx, 'studio-capture-processor');
      workletNode.port.onmessage = (ev) => this._handlePcmChunk(ev.data);
      tailNode.connect(workletNode);
      workletNode.connect(this.silentSink);
      this.captureNode = workletNode;
    } else {
      const scriptNode = ctx.createScriptProcessor(2048, 1, 1);
      scriptNode.onaudioprocess = (ev) => {
        const input = ev.inputBuffer.getChannelData(0);
        this._handlePcmChunk(new Float32Array(input));
      };
      tailNode.connect(scriptNode);
      scriptNode.connect(this.silentSink);
      this.captureNode = scriptNode;
    }
  }

  _handlePcmChunk(chunk) {
    if (this.state !== 'recording' || !chunk || chunk.length === 0) return;
    this.chunks.push(chunk);
    this.totalSamples += chunk.length;

    let sumSq = 0;
    for (let i = 0; i < chunk.length; i += 1) {
      sumSq += chunk[i] * chunk[i];
    }
    const rms = Math.sqrt(sumSq / chunk.length);
    const db = rms > 1e-6 ? 20 * Math.log10(rms) : -96;
    const norm = Math.max(0, Math.min(1, (db + 54) / 50));
    this.onMeter?.(db, norm);
  }

  _teardownMicGraph() {
    for (const nodeKey of ['captureNode', 'inputLimiterNode', 'inputGainNode', 'preFilterNode', 'sourceNode', 'silentSink']) {
      if (this[nodeKey]) {
        try { this[nodeKey].disconnect(); } catch {}
        this[nodeKey] = null;
      }
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
  }
}
