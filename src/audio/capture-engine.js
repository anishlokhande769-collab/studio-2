// Isolated 48 kHz Mono Mic Capture Engine (separate from Accompaniment bus)

const HEADSET_PATTERN = /(headphone|headset|earphone|earbud|airpod|buds|bluetooth|a2dp|hands-free|usb audio|dac)/i;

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

export class CaptureEngine {
  constructor(accompanimentEngine) {
    this.accompaniment = accompanimentEngine;
    this.outputMode = 'headphones'; // 'headphones' | 'speaker'
    this.manualOverride = null;

    this.state = 'idle'; // 'idle' | 'recording' | 'paused'
    this.stream = null;
    this.sourceNode = null;
    this.captureNode = null;
    this.silentSink = null;
    this.preFilterNode = null;
    this.distanceGainNode = null;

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
          // Before mic permission is granted, labels can be blank; default safely to headphones UI until inspected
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

  getAudioConstraints() {
    const isHeadphones = this.outputMode === 'headphones';
    return {
      audio: {
        channelCount: 1,
        sampleRate: { ideal: 48000 },
        echoCancellation: !isHeadphones,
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

  /** Finalize isolated mic buffer + editable accompaniment metadata snapshot. */
  finalizeTake() {
    if (this.state === 'recording') {
      this.pauseRecording();
    }
    this._teardownMicGraph();

    const micSamples = new Float32Array(this.totalSamples);
    let offset = 0;
    for (const chunk of this.chunks) {
      micSamples.set(chunk, offset);
      offset += chunk.length;
    }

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

    // Speaker mode applies gentle 75 Hz bleed-rumble cleanup + distance makeup gain; headphones stay 100% raw
    let tailNode = this.sourceNode;
    if (this.outputMode === 'speaker') {
      this.preFilterNode = ctx.createBiquadFilter();
      this.preFilterNode.type = 'highpass';
      this.preFilterNode.frequency.value = 75;

      this.distanceGainNode = ctx.createGain();
      this.distanceGainNode.gain.value = 1.45; // +3.2 dB gentle distance compensation

      this.sourceNode.connect(this.preFilterNode);
      this.preFilterNode.connect(this.distanceGainNode);
      tailNode = this.distanceGainNode;
    }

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
    if (this.captureNode) {
      try { this.captureNode.disconnect(); } catch {}
      this.captureNode = null;
    }
    if (this.distanceGainNode) {
      try { this.distanceGainNode.disconnect(); } catch {}
      this.distanceGainNode = null;
    }
    if (this.preFilterNode) {
      try { this.preFilterNode.disconnect(); } catch {}
      this.preFilterNode = null;
    }
    if (this.sourceNode) {
      try { this.sourceNode.disconnect(); } catch {}
      this.sourceNode = null;
    }
    if (this.silentSink) {
      try { this.silentSink.disconnect(); } catch {}
      this.silentSink = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
  }
}
