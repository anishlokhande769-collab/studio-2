// Offline Master Mixdown (24-bit WAV / MP3) & Native Capacitor Android / Web Export Bridge

import { buildAlignedMicSlice, buildMicPolishChain, processNoiseRemoval } from '../audio/polish-dsp.js';
import { LutRenderer } from '../video/lut-engine.js';
import { pickSupportedVideoMime, VIDEO_BITS_PER_SECOND } from '../video/video-recorder.js';

export const EXPORT_CHUNK_BYTES = 524288; // 512 KB streaming write/append slice

/** Render trimmed, polished mic stem + synchronized Tanpura & Tabla stem offline at 48 kHz stereo. */
export async function renderMasterMixdown(take, editState, accompanimentEngine, onProgress) {
  const sr = 48000;
  const totalSec = take.durationSec;
  const trimStartSec = (editState.trimStartPct / 100) * totalSec;
  const trimEndSec = Math.max(trimStartSec + 0.1, (editState.trimEndPct / 100) * totalSec);
  const outDuration = Math.max(0.2, trimEndSec - trimStartSec);
  const frameCount = Math.ceil(outDuration * sr);

  onProgress?.(10, 'Preparing stems...');
  const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const offlineCtx = new OfflineCtx(2, frameCount, sr);

  const masterBus = offlineCtx.createGain();
  masterBus.gain.value = 0.95;
  masterBus.connect(offlineCtx.destination);

  // 1. Mic stem (noise-removed if enabled + trimmed + latency-aligned + acoustic preset DSP)
  let processedSamples = editState.noiseRemoval
    ? processNoiseRemoval(take.micSamples, take.sampleRate)
    : take.micSamples;

  let trimmedSlice = buildAlignedMicSlice(
    processedSamples,
    trimStartSec,
    trimEndSec,
    editState.micOffsetMs || 0,
    take.sampleRate
  );
  processedSamples = null;

  let micBuf = offlineCtx.createBuffer(1, trimmedSlice.length, take.sampleRate);
  micBuf.copyToChannel(trimmedSlice, 0);
  trimmedSlice = null;

  const micSource = offlineCtx.createBufferSource();
  micSource.buffer = micBuf;
  const micGain = offlineCtx.createGain();
  micGain.gain.value = editState.micVolume / 100;

  const chain = buildMicPolishChain(offlineCtx, editState.preset, masterBus);
  micSource.connect(micGain);
  micGain.connect(chain.input);
  micSource.start(0);

  // 2. Accompaniment stem (synchronized at trimStartSec with editable post-take metadata)
  const accGain = offlineCtx.createGain();
  accGain.gain.value = editState.accVolume / 100;
  accGain.connect(masterBus);
  await accompanimentEngine.renderOffline(
    offlineCtx,
    outDuration,
    take.accompanimentMeta,
    accGain,
    trimStartSec
  );

  onProgress?.(40, 'Mixing 48 kHz master...');
  const renderedBuffer = await offlineCtx.startRendering();
  micSource.buffer = null;
  micBuf = null;

  // Gentle anti-clip normalization only if peaks exceed -0.2 dBFS
  preventDigitalClipping(renderedBuffer);
  onProgress?.(70, 'Encoding audio...');
  return renderedBuffer;
}

function preventDigitalClipping(audioBuffer) {
  let maxAbs = 0;
  for (let ch = 0; ch < audioBuffer.numberOfChannels; ch += 1) {
    const data = audioBuffer.getChannelData(ch);
    for (let i = 0; i < data.length; i += 1) {
      const a = Math.abs(data[i]);
      if (a > maxAbs) maxAbs = a;
    }
  }
  if (maxAbs > 0.98) {
    const scale = 0.97 / maxAbs;
    for (let ch = 0; ch < audioBuffer.numberOfChannels; ch += 1) {
      const data = audioBuffer.getChannelData(ch);
      for (let i = 0; i < data.length; i += 1) {
        data[i] *= scale;
      }
    }
  }
}

/** Encode AudioBuffer to 24-bit PCM Stereo WAV Blob. */
export function encodeWav24(audioBuffer) {
  const numChannels = Math.min(2, audioBuffer.numberOfChannels);
  const sr = audioBuffer.sampleRate;
  const length = audioBuffer.length;
  const bytesPerSample = 3;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = length * blockAlign;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);

  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM subchunk size
  view.setUint16(20, 1, true);  // Linear PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 24, true); // 24-bit depth
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const left = audioBuffer.getChannelData(0);
  const right = numChannels > 1 ? audioBuffer.getChannelData(1) : left;
  let offset = 44;

  for (let i = 0; i < length; i += 1) {
    for (let ch = 0; ch < numChannels; ch += 1) {
      const s = Math.max(-1, Math.min(1, ch === 0 ? left[i] : right[i]));
      const val = s < 0 ? Math.round(s * 0x800000) : Math.round(s * 0x7fffff);
      view.setUint8(offset, val & 0xff);
      view.setUint8(offset + 1, (val >> 8) & 0xff);
      view.setUint8(offset + 2, (val >> 16) & 0xff);
      offset += 3;
    }
  }

  return new Blob([buf], { type: 'audio/wav' });
}

/** Encode AudioBuffer to 320 kbps Stereo MP3 Blob using vendored lamejs. */
export function encodeMp3(audioBuffer, onProgress) {
  if (!window.lamejs || !window.lamejs.Mp3Encoder) {
    throw new Error('MP3 encoder (lamejs) is unavailable.');
  }
  const sr = audioBuffer.sampleRate;
  const leftF = audioBuffer.getChannelData(0);
  const rightF = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : leftF;
  const len = audioBuffer.length;

  const left16 = new Int16Array(len);
  const right16 = new Int16Array(len);
  for (let i = 0; i < len; i += 1) {
    const l = Math.max(-1, Math.min(1, leftF[i]));
    const r = Math.max(-1, Math.min(1, rightF[i]));
    left16[i] = l < 0 ? l * 0x8000 : l * 0x7fff;
    right16[i] = r < 0 ? r * 0x8000 : r * 0x7fff;
  }

  const encoder = new window.lamejs.Mp3Encoder(2, sr, 320);
  const blockSize = 1152;
  const mp3Chunks = [];

  for (let i = 0; i < len; i += blockSize) {
    const lChunk = left16.subarray(i, i + blockSize);
    const rChunk = right16.subarray(i, i + blockSize);
    const mp3buf = encoder.encodeBuffer(lChunk, rChunk);
    if (mp3buf.length > 0) mp3Chunks.push(mp3buf);
    if (i % (blockSize * 40) === 0) {
      onProgress?.(70 + Math.round((i / len) * 25), 'Encoding MP3...');
    }
  }
  const endBuf = encoder.flush();
  if (endBuf.length > 0) mp3Chunks.push(endBuf);

  const mp3Blob = new Blob(mp3Chunks, { type: 'audio/mpeg' });
  mp3Chunks.length = 0;
  return mp3Blob;
}

function bytesToBase64(bytes) {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/** Stream a Blob to Capacitor Filesystem in 512 KB chunks so heap memory stays under ~2 MB. */
export async function writeBlobChunked({ Filesystem, blob, path, directory, onProgress }) {
  let uri = null;
  const totalBytes = blob.size;
  for (let offset = 0; offset < totalBytes; offset += EXPORT_CHUNK_BYTES) {
    const end = Math.min(totalBytes, offset + EXPORT_CHUNK_BYTES);
    const sliceBuf = await blob.slice(offset, end).arrayBuffer();
    const chunkB64 = bytesToBase64(new Uint8Array(sliceBuf));
    if (offset === 0) {
      const writeRes = await Filesystem.writeFile({
        path,
        data: chunkB64,
        directory,
        recursive: true,
      });
      uri = writeRes?.uri || null;
    } else {
      await Filesystem.appendFile({
        path,
        data: chunkB64,
        directory,
      });
    }
    const pct = Math.min(99, 98 + Math.floor((end / Math.max(1, totalBytes)) * 1.9));
    onProgress?.(pct, 'Saving to device...');
  }
  return { uri };
}

/** Render LUT-graded Video + Mastered Stereo Audio Blob (MP4/WebM) across trimmed range. */
async function renderMasterVideo({ take, editState, audioBuffer, onProgress }) {
  const totalSec = take.durationSec;
  const trimStartSec = (editState.trimStartPct / 100) * totalSec;
  const trimEndSec = Math.max(trimStartSec + 0.1, (editState.trimEndPct / 100) * totalSec);
  const outDuration = Math.max(0.2, trimEndSec - trimStartSec);

  const videoEl = document.createElement('video');
  videoEl.muted = true;
  videoEl.playsInline = true;
  const videoUrl = URL.createObjectURL(take.videoBlob);
  videoEl.src = videoUrl;

  let ctx = null;
  let canvas = null;
  let lutRenderer = null;
  let canvasStream = null;
  let mediaDest = null;
  let srcNode = null;
  const chunks = [];

  try {
    await new Promise((resolve, reject) => {
      videoEl.onloadedmetadata = resolve;
      videoEl.onerror = () => reject(new Error('Failed to load recorded video stem.'));
    });

    const rawW = videoEl.videoWidth || 1920;
    const rawH = videoEl.videoHeight || 1080;
    const scale = Math.min(1, 1920 / Math.max(rawW, rawH), 1080 / Math.min(rawW, rawH));
    canvas = document.createElement('canvas');
    canvas.width = Math.max(2, Math.round(rawW * scale));
    canvas.height = Math.max(2, Math.round(rawH * scale));

    lutRenderer = new LutRenderer(canvas);
    await lutRenderer.setLut(editState.lutId || take.lutId || 'Golden_Baithak');
    lutRenderer.setIntensity(editState.lutIntensity ?? take.lutIntensity ?? 85);
    lutRenderer.setMirror(false);

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    ctx = new AudioCtx({ sampleRate: 48000 });
    if (ctx.state === 'suspended') await ctx.resume();

    srcNode = ctx.createBufferSource();
    srcNode.buffer = audioBuffer;
    mediaDest = ctx.createMediaStreamDestination();
    srcNode.connect(mediaDest);

    canvasStream = canvas.captureStream(30);
    const combined = new MediaStream([
      ...canvasStream.getVideoTracks(),
      ...mediaDest.stream.getAudioTracks(),
    ]);

    const mime = pickSupportedVideoMime();
    let recorder;
    try {
      recorder = new MediaRecorder(combined, { mimeType: mime, videoBitsPerSecond: VIDEO_BITS_PER_SECOND });
    } catch {
      recorder = new MediaRecorder(combined, { mimeType: mime });
    }
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    videoEl.currentTime = trimStartSec;
    await new Promise((resolve) => { videoEl.onseeked = resolve; });

    onProgress?.(78, 'Grading & muxing video...');
    recorder.start(250);
    lutRenderer.startLoop(videoEl);
    srcNode.start(0);
    await videoEl.play();

    await new Promise((resolve) => {
      const startTs = performance.now();
      const timer = window.setInterval(() => {
        const elapsed = (performance.now() - startTs) / 1000;
        const pct = Math.min(97, 78 + Math.round((elapsed / outDuration) * 19));
        onProgress?.(pct, 'Grading & muxing video...');
        if (elapsed >= outDuration || videoEl.currentTime >= trimEndSec) {
          clearInterval(timer);
          resolve();
        }
      }, 100);
    });

    lutRenderer.stopLoop();
    videoEl.pause();
    try { srcNode.stop(); } catch {}

    const blob = await new Promise((resolve) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: mime }));
      recorder.stop();
    });
    return { blob, ext: mime.includes('mp4') ? 'mp4' : 'webm' };
  } finally {
    chunks.length = 0;
    lutRenderer?.stopLoop();
    videoEl.pause();
    videoEl.removeAttribute('src');
    videoEl.load();
    URL.revokeObjectURL(videoUrl);
    canvasStream?.getTracks().forEach((t) => t.stop());
    mediaDest?.stream?.getTracks().forEach((t) => t.stop());
    if (srcNode) srcNode.buffer = null;
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    if (ctx) await ctx.close().catch(() => {});
  }
}

/** Save or share exported master via Capacitor Android (@capacitor/filesystem + @capacitor/share) or Web. */
export async function exportTakeMaster({
  take,
  editState,
  accompanimentEngine,
  format = 'wav',
  action = 'download',
  onProgress,
}) {
  let buffer = await renderMasterMixdown(take, editState, accompanimentEngine, onProgress);
  const safeSa = (take.accompanimentMeta.sa || 'Sa').replace('#', 'sharp');

  let blob;
  let ext = format === 'mp3' ? 'mp3' : 'wav';
  if (format === 'video') {
    if (!take.videoBlob) {
      buffer = null;
      throw new Error('This take has no recorded video track.');
    }
    const vid = await renderMasterVideo({ take, editState, audioBuffer: buffer, onProgress });
    buffer = null;
    blob = vid.blob;
    ext = vid.ext;
  } else {
    blob = format === 'mp3' ? encodeMp3(buffer, onProgress) : encodeWav24(buffer);
    buffer = null;
  }

  const filename = `Studio2_${safeSa}_${take.accompanimentMeta.taal}_${Date.now()}.${ext}`;
  onProgress?.(98, 'Saving export...');

  const cap = window.Capacitor;
  const isNative = Boolean(cap?.isNativePlatform?.());
  const Filesystem = cap?.Plugins?.Filesystem;
  const Share = cap?.Plugins?.Share;

  if (isNative && Filesystem) {
    const directory = action === 'share' ? 'CACHE' : 'DOCUMENTS';
    const writeRes = await writeBlobChunked({
      Filesystem,
      blob,
      path: `Studio2/${filename}`,
      directory,
      onProgress,
    });
    blob = null;

    if (action === 'share' && Share) {
      await Share.share({
        title: take.title || 'Studio 2.0 Master',
        text: `${take.accompanimentMeta.sa} • ${take.accompanimentMeta.taal} (${editState.preset})`,
        url: writeRes.uri,
        dialogTitle: 'Share Studio 2.0 Master',
      });
    }
    onProgress?.(100, 'Complete');
    return { filename, uri: writeRes.uri, native: true };
  }

  // Web / Desktop browser fallback
  if (action === 'share' && navigator.canShare) {
    const file = new File([blob], filename, { type: blob.type });
    if (navigator.canShare({ files: [file] })) {
      await navigator.share({
        title: take.title || 'Studio 2.0 Master',
        files: [file],
      });
      blob = null;
      onProgress?.(100, 'Shared');
      return { filename, native: false };
    }
  }

  const url = URL.createObjectURL(blob);
  blob = null;
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  onProgress?.(100, 'Downloaded');
  return { filename, native: false };
}
