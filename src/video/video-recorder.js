// Decoupled Raw Camera Video-Only Recorder (audio: false; mic is captured separately at 48 kHz PCM)

const VIDEO_MIME_CANDIDATES = [
  'video/mp4;codecs=avc1',
  'video/mp4',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
];

export function pickSupportedVideoMime() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return 'video/webm';
  }
  return VIDEO_MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';
}

export class VideoRecorder {
  constructor() {
    this.facingMode = 'user'; // 'user' | 'environment'
    this.stream = null;
    this.videoEl = null;
    this.recorder = null;
    this.chunks = [];
    this.mimeType = 'video/webm';
    this.state = 'idle'; // 'idle' | 'recording' | 'paused'
  }

  async startPreview(videoEl) {
    this.videoEl = videoEl;
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }

    // Strict isolation: audio: false ensures camera never captures or mixes audio
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: this.facingMode },
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 30 },
      },
      audio: false,
    });

    if (this.videoEl) {
      this.videoEl.srcObject = this.stream;
      this.videoEl.muted = true;
      this.videoEl.playsInline = true;
      await this.videoEl.play().catch(() => {});
    }
    return this.stream;
  }

  async flipCamera() {
    this.facingMode = this.facingMode === 'user' ? 'environment' : 'user';
    if (this.videoEl && this.state === 'idle') {
      await this.startPreview(this.videoEl);
    }
    return this.facingMode;
  }

  stopPreview() {
    if (this.state !== 'idle') return;
    if (this.videoEl) {
      this.videoEl.srcObject = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
  }

  async startOrResumeRecording(videoEl) {
    if (!this.stream) {
      await this.startPreview(videoEl || this.videoEl);
    }
    if (this.state === 'paused' && this.recorder && this.recorder.state === 'paused') {
      this.recorder.resume();
      this.state = 'recording';
      return;
    }

    this.chunks = [];
    this.mimeType = pickSupportedVideoMime();
    const opts = MediaRecorder.isTypeSupported?.(this.mimeType) ? { mimeType: this.mimeType } : undefined;
    this.recorder = new MediaRecorder(this.stream, opts);
    this.recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) this.chunks.push(ev.data);
    };
    this.recorder.start(250);
    this.state = 'recording';
  }

  pauseRecording() {
    if (this.recorder && this.recorder.state === 'recording') {
      this.recorder.pause();
      this.state = 'paused';
    }
  }

  async finalizeVideo() {
    if (!this.recorder || this.recorder.state === 'inactive') {
      this.state = 'idle';
      return null;
    }
    const blob = await new Promise((resolve) => {
      this.recorder.onstop = () => {
        resolve(new Blob(this.chunks, { type: this.mimeType || 'video/webm' }));
      };
      this.recorder.stop();
    });
    this.state = 'idle';
    this.chunks = [];
    this.recorder = null;
    return {
      videoBlob: blob,
      videoMimeType: blob.type || this.mimeType,
      facingMode: this.facingMode,
    };
  }

  discard() {
    if (this.recorder && this.recorder.state !== 'inactive') {
      try { this.recorder.stop(); } catch {}
    }
    this.recorder = null;
    this.chunks = [];
    this.state = 'idle';
  }
}
