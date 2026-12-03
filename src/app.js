// Studio 2.0 — Thin UI Coordinator (connects DOM to isolated audio & native modules)

import { AccompanimentEngine } from './audio/accompaniment-engine.js';
import { CaptureEngine } from './audio/capture-engine.js';
import { PolishPlayer, computeWaveformPeaks } from './audio/polish-dsp.js';
import { exportTakeMaster } from './native/export-bridge.js';
import { LutRenderer, LUT_PRESETS } from './video/lut-engine.js';
import { VideoRecorder } from './video/video-recorder.js';

const $ = (id) => document.getElementById(id);

const SVG_ICONS = {
  headphones: '<path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/>',
  speaker: '<rect x="4" y="2" width="16" height="20" rx="2"/><circle cx="12" cy="14" r="4"/><line x1="12" y1="6" x2="12.01" y2="6"/>',
  record: '<circle cx="12" cy="12" r="7"/>',
  pause: '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>',
  play: '<polygon points="7 5 19 12 7 19 7 5"/>',
};

function setSvgIcon(svgEl, name) {
  if (!svgEl || !SVG_ICONS[name]) return;
  const isFilled = name === 'record' || name === 'pause' || name === 'play';
  svgEl.setAttribute('fill', isFilled ? 'currentColor' : 'none');
  if (isFilled) {
    svgEl.removeAttribute('stroke');
  } else {
    svgEl.setAttribute('stroke', 'currentColor');
    svgEl.setAttribute('stroke-width', '2');
    svgEl.setAttribute('stroke-linecap', 'round');
    svgEl.setAttribute('stroke-linejoin', 'round');
  }
  svgEl.dataset.icon = name;
  svgEl.innerHTML = SVG_ICONS[name];
}

function formatTime(totalSec) {
  const sec = Math.max(0, Math.floor(totalSec));
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function formatCents(cents) {
  return `${cents >= 0 ? '+' : ''}${cents} ct`;
}

function setToggleState(btn, on, dimPanel = null) {
  btn.setAttribute('aria-checked', String(on));
  if (dimPanel) dimPanel.classList.toggle('is-dimmed', !on);
}

function setPillGroupActive(selector, matchAttr, value) {
  document.querySelectorAll(selector).forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset[matchAttr] === String(value)));
  });
}

(function initStudio() {
  const accompaniment = new AccompanimentEngine();
  const capture = new CaptureEngine(accompaniment);
  const player = new PolishPlayer(accompaniment);
  const videoRecorder = new VideoRecorder();

  const liveVideoEl = $('live-camera-video');
  const liveCanvasEl = $('live-lut-canvas');
  const liveLut = new LutRenderer(liveCanvasEl);

  const editVideoEl = $('edit-playback-video');
  const editCanvasEl = $('edit-lut-canvas');
  const editLut = new LutRenderer(editCanvasEl);

  // Pre-fetch offline 48 kHz WAV samples + 6 .cube LUTs immediately on startup
  accompaniment.preloadRawSamples().catch(() => {});
  liveLut.preloadAllLuts().catch(() => {});

  let activeTab = 'record';
  let captureMode = 'audio'; // 'audio' | 'video'
  let activeLutId = 'Golden_Baithak';
  let activeLutIntensity = 85;
  let currentTake = null;
  let editVideoUrl = null;
  let takeCounter = 0;
  let exportFormat = 'wav';
  let timerRaf = null;
  let toastTimer = null;

  // --- Toast helper ---
  const toastEl = $('studio-toast');
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3200);
  }

  // --- Waveform Bars initialization ---
  const liveWaveEl = $('live-waveform');
  const defaultLiveHeights = [
    18, 26, 42, 30, 56, 70, 48, 64, 82, 54, 38, 66,
    90, 74, 46, 62, 78, 92, 68, 44, 58, 84, 72, 48,
    64, 76, 52, 36, 58, 70, 44, 32, 48, 34, 24, 18,
  ];
  const liveBars = defaultLiveHeights.map((h, idx) => {
    const bar = document.createElement('div');
    bar.className = 'wave-bar' + (idx % 3 === 0 ? ' is-accent' : '');
    bar.style.height = `${h}%`;
    liveWaveEl.appendChild(bar);
    return bar;
  });

  const editWaveEl = $('edit-waveform');
  const defaultEditHeights = [
    22, 34, 58, 44, 72, 88, 60, 48, 80, 94, 68, 52,
    76, 84, 56, 40, 66, 90, 74, 48, 62, 86, 70, 44,
    58, 78, 64, 38, 52, 68, 46, 30, 42, 28, 20,
  ];
  const editBars = defaultEditHeights.map((h, i) => {
    const bar = document.createElement('div');
    bar.className = 'wave-bar' + (i >= 4 && i <= 30 ? ' is-accent' : '');
    bar.style.height = `${h}%`;
    editWaveEl.appendChild(bar);
    return bar;
  });

  function paintEditWaveform(heights) {
    const trimStart = Number($('trim-start').value);
    const trimEnd = Number($('trim-end').value);
    heights.forEach((h, i) => {
      const bar = editBars[i];
      if (!bar) return;
      const pct = (i / Math.max(1, heights.length - 1)) * 100;
      bar.style.height = `${h}%`;
      bar.classList.toggle('is-accent', pct >= trimStart && pct <= trimEnd);
    });
  }

  // --- Pure Auto-Detect Audio Route Pill (Read-Only) ---
  const routePill = $('audio-route-pill');
  const outputIcon = $('output-status-icon');
  const outputLabel = $('output-status-label');
  const bleedNote = $('bleed-status-note');

  function renderAudioRoute({ outputRoute, outputMode }) {
    const isHp = outputMode === 'headphones';
    setSvgIcon(outputIcon, isHp ? 'headphones' : 'speaker');
    outputLabel.textContent = outputRoute || 'Phone Speaker';
    routePill.title = `Auto-detected route: ${outputLabel.textContent}`;
    bleedNote.textContent = '48 kHz Built-in Mic';
    syncSpeakerSafeMetronome();
  }

  capture.onRouteChange = renderAudioRoute;
  capture.initDeviceWatcher();

  // --- Capture Mode (Audio Only vs Video + Audio) & Live LUT Camera ---
  const modeAudioBtn = $('mode-audio-btn');
  const modeVideoBtn = $('mode-video-btn');
  const videoPreviewWrap = $('video-preview-wrap');
  const cameraFlipBtn = $('camera-flip-btn');
  const cameraFacingLabel = $('camera-facing-label');

  function syncVideoStageAspect(videoEl) {
    const stage = videoEl?.closest('.video-stage');
    if (!stage) return;
    if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
      const ratio = `${videoEl.videoWidth} / ${videoEl.videoHeight}`;
      stage.style.setProperty('--video-aspect', ratio);
      stage.style.aspectRatio = ratio;
    } else {
      stage.style.removeProperty('--video-aspect');
      stage.style.removeProperty('aspect-ratio');
    }
  }

  liveVideoEl.addEventListener('loadedmetadata', () => syncVideoStageAspect(liveVideoEl));
  liveVideoEl.addEventListener('resize', () => syncVideoStageAspect(liveVideoEl));
  editVideoEl.addEventListener('loadedmetadata', () => syncVideoStageAspect(editVideoEl));
  editVideoEl.addEventListener('resize', () => syncVideoStageAspect(editVideoEl));

  async function setCaptureMode(mode) {
    if (capture.state !== 'idle') {
      showToast('Finish or discard current take before switching capture mode.');
      return;
    }
    captureMode = mode === 'video' ? 'video' : 'audio';
    const isVid = captureMode === 'video';
    modeAudioBtn.setAttribute('aria-pressed', String(!isVid));
    modeVideoBtn.setAttribute('aria-pressed', String(isVid));
    videoPreviewWrap.hidden = !isVid;

    if (isVid) {
      try {
        await liveLut.preloadAllLuts();
        await liveLut.setLut(activeLutId);
        liveLut.setIntensity(activeLutIntensity);
        liveLut.setMirror(videoRecorder.facingMode === 'user');
        await videoRecorder.startPreview(liveVideoEl);
        syncVideoStageAspect(liveVideoEl);
        liveLut.startLoop(liveVideoEl);
      } catch (err) {
        showToast(`Camera access needed: ${err.message || 'Check camera permission'}`);
        captureMode = 'audio';
        modeAudioBtn.setAttribute('aria-pressed', 'true');
        modeVideoBtn.setAttribute('aria-pressed', 'false');
        videoPreviewWrap.hidden = true;
      }
    } else {
      liveLut.stopLoop();
      videoRecorder.stopPreview();
      syncVideoStageAspect(liveVideoEl);
    }
  }

  modeAudioBtn.addEventListener('click', () => setCaptureMode('audio'));
  modeVideoBtn.addEventListener('click', () => setCaptureMode('video'));

  cameraFlipBtn.addEventListener('click', async () => {
    try {
      const nextFacing = await videoRecorder.flipCamera();
      cameraFacingLabel.textContent = nextFacing === 'user' ? 'Front Cam' : 'Back Cam';
      liveLut.setMirror(nextFacing === 'user');
    } catch (err) {
      showToast(`Camera switch failed: ${err.message || err}`);
    }
  });

  function syncLutUI(lutId, intensity) {
    activeLutId = lutId;
    activeLutIntensity = intensity;
    setPillGroupActive('.live-lut-pill', 'lut', lutId);
    setPillGroupActive('.edit-lut-pill', 'lut', lutId);
    $('live-lut-intensity').value = intensity;
    $('live-lut-intensity-readout').textContent = `${intensity}%`;
    $('edit-lut-intensity').value = intensity;
    $('edit-lut-intensity-readout').textContent = `${intensity}%`;
    const presetName = LUT_PRESETS.find((p) => p.id === lutId)?.name || lutId;
    $('edit-lut-summary').textContent = `${presetName} • ${intensity}%`;

    liveLut.setLut(lutId).catch(() => {});
    liveLut.setIntensity(intensity);
    editLut.setLut(lutId).then(() => {
      if (currentTake?.videoBlob && editVideoEl.readyState >= 2) {
        editLut.renderFrame(editVideoEl);
      }
    }).catch(() => {});
    editLut.setIntensity(intensity);

    if (currentTake) {
      currentTake.lutId = lutId;
      currentTake.lutIntensity = intensity;
    }
  }

  document.querySelectorAll('.live-lut-pill, .edit-lut-pill').forEach((btn) => {
    btn.addEventListener('click', () => syncLutUI(btn.dataset.lut, activeLutIntensity));
  });
  $('live-lut-intensity').addEventListener('input', (e) => syncLutUI(activeLutId, Number(e.target.value)));
  $('edit-lut-intensity').addEventListener('input', (e) => syncLutUI(activeLutId, Number(e.target.value)));

  // --- Tab switching (Record vs Edit & Polish) ---
  const tabRecord = $('tab-record');
  const tabEdit = $('tab-edit');
  const panelRecord = $('panel-record');
  const panelEdit = $('panel-edit');

  function switchTab(target) {
    activeTab = target;
    const isRec = target === 'record';
    tabRecord.setAttribute('aria-selected', String(isRec));
    tabRecord.tabIndex = isRec ? 0 : -1;
    tabEdit.setAttribute('aria-selected', String(!isRec));
    tabEdit.tabIndex = !isRec ? 0 : -1;
    panelRecord.hidden = !isRec;
    panelEdit.hidden = isRec;

    if (isRec) {
      player.stop();
      setSvgIcon($('play-pause-icon'), 'play');
    } else if (capture.state === 'idle') {
      accompaniment.stop();
    }
  }

  tabRecord.addEventListener('click', () => switchTab('record'));
  tabEdit.addEventListener('click', () => switchTab('edit'));

  // --- Accompaniment state sync (shared between Record tab and Post-Take Edit panel) ---
  function syncAccompanimentUI() {
    const p = accompaniment.getParams();
    const centText = p.cents === 0 ? '' : ` ${p.cents > 0 ? '+' : ''}${p.cents}ct`;

    // Record tab UI
    $('tanpura-summary').textContent = `${p.sa}${centText} • ${p.string}`;
    $('cents-readout').textContent = formatCents(p.cents);
    $('tanpura-vol').value = p.tanpuraVol;
    $('tanpura-vol-readout').textContent = `${p.tanpuraVol}%`;
    setToggleState($('tanpura-toggle'), p.tanpuraOn, $('tanpura-controls'));
    setPillGroupActive('.sa-pill', 'note', p.sa);
    setPillGroupActive('.string-pill', 'string', p.string);

    $('tabla-summary').textContent = `${p.taal} • ${p.bpm} BPM`;
    $('laya-slider').value = p.bpm;
    $('laya-readout').textContent = `${p.bpm} BPM`;
    $('tabla-vol').value = p.tablaVol;
    $('tabla-vol-readout').textContent = `${p.tablaVol}%`;
    setToggleState($('tabla-toggle'), p.tablaOn, $('tabla-controls'));
    setPillGroupActive('.taal-pill', 'taal', p.taal);

    // Edit & Polish post-take accompaniment UI
    $('edit-acc-summary').textContent = `${p.sa}${centText} • ${p.string} • ${p.taal} ${p.bpm} BPM`;
    setToggleState($('edit-tanpura-toggle'), p.tanpuraOn);
    $('edit-sa-select').value = p.sa;
    $('edit-string-select').value = p.string;
    $('edit-cents-readout').textContent = formatCents(p.cents);
    $('edit-tanpura-vol').value = p.tanpuraVol;
    $('edit-tanpura-vol-readout').textContent = `${p.tanpuraVol}%`;

    setToggleState($('edit-tabla-toggle'), p.tablaOn);
    $('edit-taal-select').value = p.taal;
    $('edit-bpm-slider').value = p.bpm;
    $('edit-bpm-readout').textContent = String(p.bpm);
    $('edit-tabla-vol').value = p.tablaVol;
    $('edit-tabla-vol-readout').textContent = `${p.tablaVol}%`;

    // Metronome UI (Record + Edit)
    $('metro-summary').textContent = `${p.metroBpm} BPM • ${p.metroBeatsPerBar}/4`;
    setToggleState($('metro-toggle'), p.metroOn, $('metro-controls'));
    $('metro-bpm-slider').value = p.metroBpm;
    $('metro-bpm-readout').textContent = String(p.metroBpm);
    $('metro-beats-readout').textContent = String(p.metroBeatsPerBar);
    $('metro-vol-slider').value = p.metroVol;
    $('metro-vol-readout').textContent = `${p.metroVol}%`;
    setToggleState($('edit-metro-toggle'), p.metroOn);
    $('edit-metro-vol').value = p.metroVol;
    $('edit-metro-vol-readout').textContent = `${p.metroVol}%`;
    renderMetroBeatDots(p.metroBeatsPerBar);

    if (currentTake) {
      currentTake.accompanimentMeta = { ...p };
      currentTake.title = `Take ${String(takeCounter).padStart(2, '0')} • ${p.sa} ${p.taal}`;
      $('take-title').textContent = currentTake.title;
    }
  }

  function syncSpeakerSafeMetronome() {
    const safe = capture.state === 'recording' && capture.outputRoute === 'Phone Speaker';
    accompaniment.setMetronomeSpeakerSafe(safe);
    const badge = $('metro-speaker-badge');
    if (badge) badge.hidden = !safe;
  }

  const metroDotsWrap = $('metro-beat-dots');
  let metroDotEls = [];
  function renderMetroBeatDots(count) {
    if (metroDotEls.length === count) return;
    metroDotsWrap.innerHTML = '';
    metroDotEls = [];
    for (let i = 0; i < count; i += 1) {
      const dot = document.createElement('span');
      dot.className = 'metro-dot' + (i === 0 ? ' is-beat-one' : '');
      metroDotsWrap.appendChild(dot);
      metroDotEls.push(dot);
    }
  }

  accompaniment.setOnMetroBeat((beatNum) => {
    metroDotEls.forEach((d, idx) => d.classList.toggle('is-active', idx === beatNum - 1));
    window.setTimeout(() => {
      metroDotEls.forEach((d) => d.classList.remove('is-active'));
    }, 120);
  });

  function applyAccompanimentChange(patch, auditionOnRecord = false) {
    const structural = 'sa' in patch || 'taal' in patch || 'bpm' in patch ||
      'tanpuraOn' in patch || 'tablaOn' in patch ||
      'metroOn' in patch || 'metroBpm' in patch || 'metroBeatsPerBar' in patch;
    accompaniment.updateParams(patch);
    syncAccompanimentUI();
    const p = accompaniment.getParams();

    if (activeTab === 'record') {
      if (!p.tanpuraOn && !p.tablaOn && !p.metroOn) {
        accompaniment.stop();
      } else if ((auditionOnRecord && !accompaniment.isRunning) || (accompaniment.isRunning && structural)) {
        accompaniment.start(0).catch(() => {});
      }
    } else if (activeTab === 'edit' && player.isPlaying && structural) {
      player.play(player.getCurrentPlayhead()).catch(() => {});
    }
  }

  // Tabla beat pulse indicator
  const beatDot = $('tabla-beat-dot');
  const beatLabel = $('tabla-beat-label');
  accompaniment.setOnBeat((beatNum, isSam) => {
    beatLabel.textContent = String(beatNum);
    beatDot.classList.toggle('is-sam', isSam);
    beatDot.classList.toggle('is-beat', !isSam);
    setTimeout(() => {
      beatDot.classList.remove('is-sam', 'is-beat');
    }, 110);
  });

  // --- Record Tab Accompaniment Controls ---
  $('tanpura-toggle').addEventListener('click', () => {
    const next = !accompaniment.params.tanpuraOn;
    applyAccompanimentChange({ tanpuraOn: next }, next);
  });

  $('tabla-toggle').addEventListener('click', () => {
    const next = !accompaniment.params.tablaOn;
    applyAccompanimentChange({ tablaOn: next }, next);
  });

  document.querySelectorAll('.sa-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyAccompanimentChange({ sa: btn.dataset.note }, accompaniment.params.tanpuraOn || accompaniment.params.tablaOn);
    });
  });

  document.querySelectorAll('.string-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyAccompanimentChange({ string: btn.dataset.string }, accompaniment.params.tanpuraOn);
    });
  });

  $('cents-minus').addEventListener('click', () => {
    applyAccompanimentChange({ cents: Math.max(-50, accompaniment.params.cents - 5) });
  });
  $('cents-plus').addEventListener('click', () => {
    applyAccompanimentChange({ cents: Math.min(50, accompaniment.params.cents + 5) });
  });

  $('tanpura-vol').addEventListener('input', (e) => {
    accompaniment.setTanpuraVolume(e.target.value);
    syncAccompanimentUI();
  });

  document.querySelectorAll('.taal-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyAccompanimentChange({ taal: btn.dataset.taal }, accompaniment.params.tablaOn);
    });
  });

  $('laya-slider').addEventListener('input', (e) => {
    applyAccompanimentChange({ bpm: Number(e.target.value) });
  });

  $('tabla-vol').addEventListener('input', (e) => {
    accompaniment.setTablaVolume(e.target.value);
    syncAccompanimentUI();
  });

  // --- Record Tab Metronome Controls ---
  $('metro-toggle').addEventListener('click', () => {
    const next = !accompaniment.params.metroOn;
    applyAccompanimentChange({ metroOn: next }, next);
  });
  $('metro-bpm-slider').addEventListener('input', (e) => {
    applyAccompanimentChange({ metroBpm: Number(e.target.value) });
  });
  $('metro-beats-minus').addEventListener('click', () => {
    applyAccompanimentChange({ metroBeatsPerBar: Math.max(2, accompaniment.params.metroBeatsPerBar - 1) });
  });
  $('metro-beats-plus').addEventListener('click', () => {
    applyAccompanimentChange({ metroBeatsPerBar: Math.min(8, accompaniment.params.metroBeatsPerBar + 1) });
  });
  $('metro-vol-slider').addEventListener('input', (e) => {
    accompaniment.setMetronomeVolume(e.target.value);
    syncAccompanimentUI();
  });

  // --- Post-Take Edit Accompaniment Controls ---
  $('edit-metro-toggle').addEventListener('click', () => {
    applyAccompanimentChange({ metroOn: !accompaniment.params.metroOn });
  });
  $('edit-metro-vol').addEventListener('input', (e) => {
    accompaniment.setMetronomeVolume(e.target.value);
    syncAccompanimentUI();
  });
  $('edit-tanpura-toggle').addEventListener('click', () => {
    applyAccompanimentChange({ tanpuraOn: !accompaniment.params.tanpuraOn });
  });
  $('edit-tabla-toggle').addEventListener('click', () => {
    applyAccompanimentChange({ tablaOn: !accompaniment.params.tablaOn });
  });
  $('edit-sa-select').addEventListener('change', (e) => {
    applyAccompanimentChange({ sa: e.target.value });
  });
  $('edit-string-select').addEventListener('change', (e) => {
    applyAccompanimentChange({ string: e.target.value });
  });
  $('edit-cents-minus').addEventListener('click', () => {
    applyAccompanimentChange({ cents: Math.max(-50, accompaniment.params.cents - 5) });
  });
  $('edit-cents-plus').addEventListener('click', () => {
    applyAccompanimentChange({ cents: Math.min(50, accompaniment.params.cents + 5) });
  });
  $('edit-tanpura-vol').addEventListener('input', (e) => {
    accompaniment.setTanpuraVolume(e.target.value);
    syncAccompanimentUI();
  });
  $('edit-taal-select').addEventListener('change', (e) => {
    applyAccompanimentChange({ taal: e.target.value });
  });
  $('edit-bpm-slider').addEventListener('input', (e) => {
    applyAccompanimentChange({ bpm: Number(e.target.value) });
  });
  $('edit-tabla-vol').addEventListener('input', (e) => {
    accompaniment.setTablaVolume(e.target.value);
    syncAccompanimentUI();
  });

  // --- Recording Transport & Live Meter ---
  const recordBtn = $('record-btn');
  const recordIcon = $('record-icon');
  const recDot = $('rec-dot');
  const recStateLabel = $('rec-state-label');
  const timerDisplay = $('timer-display');
  const meterFill = $('input-meter-fill');
  const inputDb = $('input-db');
  const micInputGainSlider = $('mic-input-gain');
  const micInputGainReadout = $('mic-input-gain-readout');

  micInputGainSlider.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    capture.setInputGain(val);
    micInputGainReadout.textContent = `${val}%`;
  });

  capture.onMeter = (db, norm) => {
    meterFill.style.width = `${Math.round(norm * 100)}%`;
    inputDb.textContent = db <= -80 ? '-inf dB' : `${Math.round(db)} dB`;
    // Shift waveform bars smoothly with live mic level
    for (let i = 0; i < liveBars.length - 1; i += 1) {
      liveBars[i].style.height = liveBars[i + 1].style.height;
    }
    const barH = Math.max(14, Math.min(96, Math.round(14 + norm * 82)));
    liveBars[liveBars.length - 1].style.height = `${barH}%`;
  };

  function updateRecordTimerLoop() {
    if (capture.state === 'recording') {
      timerDisplay.textContent = formatTime(capture.getElapsedSeconds());
      timerRaf = requestAnimationFrame(updateRecordTimerLoop);
    }
  }

  function renderRecordState() {
    const isRec = capture.state === 'recording';
    const isPaused = capture.state === 'paused';
    recordBtn.setAttribute('aria-pressed', String(isRec));
    recordBtn.classList.toggle('is-recording', isRec);
    recDot.classList.toggle('is-recording', isRec);
    setSvgIcon(recordIcon, isRec ? 'pause' : 'record');
    const srKhz = Math.round((capture.sampleRate || 48000) / 1000);
    recStateLabel.textContent = isRec
      ? `Recording • ${srKhz} kHz`
      : isPaused
        ? `Paused • ${srKhz} kHz`
        : `Ready • ${srKhz} kHz`;
    syncSpeakerSafeMetronome();
  }

  recordBtn.addEventListener('click', async () => {
    try {
      if (capture.state === 'recording') {
        capture.pauseRecording();
        if (captureMode === 'video') videoRecorder.pauseRecording();
        cancelAnimationFrame(timerRaf);
        renderRecordState();
      } else {
        if (captureMode === 'video') {
          await videoRecorder.startOrResumeRecording(liveVideoEl);
        }
        await capture.startRecording();
        renderRecordState();
        updateRecordTimerLoop();
      }
    } catch (err) {
      showToast(`Mic/camera access needed: ${err.message || 'Check permissions'}`);
      capture.discardTake();
      videoRecorder.discard();
      renderRecordState();
    }
  });

  $('discard-btn').addEventListener('click', () => {
    capture.discardTake();
    videoRecorder.discard();
    cancelAnimationFrame(timerRaf);
    timerDisplay.textContent = '00:00';
    meterFill.style.width = '0%';
    inputDb.textContent = '-inf dB';
    liveBars.forEach((b, idx) => { b.style.height = `${defaultLiveHeights[idx]}%`; });
    renderRecordState();
  });

  function loadTakeIntoEditor(take) {
    takeCounter += 1;
    take.title = `Take ${String(takeCounter).padStart(2, '0')} • ${take.accompanimentMeta.sa} ${take.accompanimentMeta.taal}`;
    currentTake = take;
    player.setTake(take);

    if (editVideoUrl) {
      URL.revokeObjectURL(editVideoUrl);
      editVideoUrl = null;
    }
    const hasVideo = Boolean(take.videoBlob);
    $('edit-video-card').hidden = !hasVideo;
    $('export-format-video').hidden = !hasVideo;
    if (exportFormat === 'video' && !hasVideo) {
      exportFormat = 'wav';
      setPillGroupActive('.export-format-btn', 'format', 'wav');
    }

    if (hasVideo) {
      editVideoUrl = URL.createObjectURL(take.videoBlob);
      editVideoEl.src = editVideoUrl;
      editLut.preloadAllLuts().then(() => syncLutUI(take.lutId || activeLutId, take.lutIntensity ?? activeLutIntensity)).catch(() => {});
      editVideoEl.onloadeddata = () => {
        syncVideoStageAspect(editVideoEl);
        editLut.renderFrame(editVideoEl);
      };
    }

    $('take-title').textContent = take.title;
    $('trim-start').value = 0;
    $('trim-end').value = 100;
    resetCueSliders();
    setMicSyncOffset(0);
    $('bt-offset-chip').hidden = take.outputRoute !== 'Bluetooth';
    updateTrimUI();

    const peaks = computeWaveformPeaks(take.micSamples, editBars.length);
    paintEditWaveform(peaks);
    updatePlayheadUI(0, take.durationSec);
    syncAccompanimentUI();
  }

  $('done-edit-btn').addEventListener('click', async () => {
    cancelAnimationFrame(timerRaf);
    if (capture.state !== 'idle' && capture.getElapsedSeconds() > 0.15) {
      const videoMeta = captureMode === 'video' ? await videoRecorder.finalizeVideo() : null;
      const take = capture.finalizeTake();
      if (videoMeta) {
        take.videoBlob = videoMeta.videoBlob;
        take.videoMimeType = videoMeta.videoMimeType;
        take.lutId = activeLutId;
        take.lutIntensity = activeLutIntensity;
      }
      timerDisplay.textContent = '00:00';
      meterFill.style.width = '0%';
      inputDb.textContent = '-inf dB';
      renderRecordState();
      loadTakeIntoEditor(take);
    } else if (capture.state !== 'idle') {
      capture.discardTake();
      videoRecorder.discard();
      renderRecordState();
    }
    if (captureMode === 'video') {
      liveLut.stopLoop();
      videoRecorder.stopPreview();
    }
    switchTab('edit');
  });

  // --- Edit & Polish Controls ---
  const trimStartInput = $('trim-start');
  const trimEndInput = $('trim-end');
  const trimLeftMask = $('trim-left-mask');
  const trimRightMask = $('trim-right-mask');
  const trimStartTime = $('trim-start-time');
  const trimEndTime = $('trim-end-time');
  const playheadLine = $('playhead-line');
  const playheadReadout = $('playhead-readout');

  function updateTrimUI() {
    let startVal = Number(trimStartInput.value);
    let endVal = Number(trimEndInput.value);
    if (endVal - startVal < 5) {
      if (document.activeElement === trimStartInput) {
        startVal = Math.max(0, endVal - 5);
        trimStartInput.value = startVal;
      } else {
        endVal = Math.min(100, startVal + 5);
        trimEndInput.value = endVal;
      }
    }

    trimLeftMask.style.width = `${startVal}%`;
    trimRightMask.style.width = `${100 - endVal}%`;
    player.updateEditState({ trimStartPct: startVal, trimEndPct: endVal });

    const total = currentTake?.durationSec || 0;
    trimStartTime.textContent = formatTime((startVal / 100) * total);
    trimEndTime.textContent = formatTime((endVal / 100) * total);

    const peaks = currentTake ? computeWaveformPeaks(currentTake.micSamples, editBars.length) : defaultEditHeights;
    paintEditWaveform(peaks);
  }

  trimStartInput.addEventListener('input', updateTrimUI);
  trimEndInput.addEventListener('input', updateTrimUI);

  function updatePlayheadUI(curSec, endSec) {
    const total = currentTake?.durationSec || 0;
    const pct = total > 0 ? Math.max(0, Math.min(100, (curSec / total) * 100)) : 0;
    playheadLine.style.left = `${pct}%`;
    $('waveform-viewport').setAttribute('aria-valuenow', String(Math.round(pct)));
    playheadReadout.textContent = `${formatTime(curSec)} / ${formatTime(endSec || total)}`;
  }

  player.onProgress = updatePlayheadUI;
  player.onEnded = () => {
    setSvgIcon($('play-pause-icon'), 'play');
    editLut.stopLoop();
    editVideoEl.pause();
  };

  $('waveform-viewport').addEventListener('click', (e) => {
    if (!currentTake || currentTake.durationSec <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const targetSec = pct * currentTake.durationSec;
    player.seek(targetSec, false);
    if (currentTake.videoBlob) {
      editVideoEl.currentTime = targetSec;
      editVideoEl.onseeked = () => editLut.renderFrame(editVideoEl);
    }
  });

  $('play-pause-btn').addEventListener('click', async () => {
    if (!currentTake || currentTake.micSamples.length === 0) {
      showToast('Record a take first to preview or polish.');
      return;
    }
    if (player.isPlaying) {
      player.pause();
      setSvgIcon($('play-pause-icon'), 'play');
      editLut.stopLoop();
      editVideoEl.pause();
    } else {
      await player.play();
      setSvgIcon($('play-pause-icon'), 'pause');
      if (currentTake.videoBlob) {
        editVideoEl.currentTime = player.getCurrentPlayhead();
        editLut.setMirror(false);
        editLut.startLoop(editVideoEl);
        editVideoEl.play().catch(() => {});
      }
    }
  });

  $('skip-back-btn').addEventListener('click', () => {
    if (!currentTake) return;
    player.seek(-5, true);
    if (currentTake.videoBlob) editVideoEl.currentTime = player.getCurrentPlayhead();
  });

  $('skip-fwd-btn').addEventListener('click', () => {
    if (!currentTake) return;
    player.seek(5, true);
    if (currentTake.videoBlob) editVideoEl.currentTime = player.getCurrentPlayhead();
  });

  // --- Timeline Cue Ranges (Tanpura & Tabla) ---
  function resetCueSliders() {
    $('tanpura-cue-in').value = 0;
    $('tanpura-cue-out').value = 100;
    $('tabla-cue-in').value = 0;
    $('tabla-cue-out').value = 100;
    syncCueState();
  }

  function syncCueState(changedTarget = null) {
    let tanIn = Number($('tanpura-cue-in').value);
    let tanOut = Number($('tanpura-cue-out').value);
    if (tanOut - tanIn < 2) {
      if (changedTarget === 'tanIn') {
        tanIn = Math.max(0, tanOut - 2);
        $('tanpura-cue-in').value = tanIn;
      } else {
        tanOut = Math.min(100, tanIn + 2);
        $('tanpura-cue-out').value = tanOut;
      }
    }

    let tabIn = Number($('tabla-cue-in').value);
    let tabOut = Number($('tabla-cue-out').value);
    if (tabOut - tabIn < 2) {
      if (changedTarget === 'tabIn') {
        tabIn = Math.max(0, tabOut - 2);
        $('tabla-cue-in').value = tabIn;
      } else {
        tabOut = Math.min(100, tabIn + 2);
        $('tabla-cue-out').value = tabOut;
      }
    }

    const total = currentTake?.durationSec || 0;
    const tanInSec = (tanIn / 100) * total;
    const tanOutSec = (tanOut / 100) * total;
    const tabInSec = (tabIn / 100) * total;
    const tabOutSec = (tabOut / 100) * total;

    $('tanpura-cue-in-time').textContent = formatTime(tanInSec);
    $('tanpura-cue-out-time').textContent = formatTime(tanOutSec);
    $('tabla-cue-in-time').textContent = formatTime(tabInSec);
    $('tabla-cue-out-time').textContent = formatTime(tabOutSec);

    const cuePatch = total > 0
      ? {
          tanpuraCueInSec: tanIn === 0 ? null : tanInSec,
          tanpuraCueOutSec: tanOut === 100 ? null : tanOutSec,
          tablaCueInSec: tabIn === 0 ? null : tabInSec,
          tablaCueOutSec: tabOut === 100 ? null : tabOutSec,
        }
      : {
          tanpuraCueInSec: null,
          tanpuraCueOutSec: null,
          tablaCueInSec: null,
          tablaCueOutSec: null,
        };

    accompaniment.updateParams(cuePatch);
    if (currentTake) {
      Object.assign(currentTake.accompanimentMeta, cuePatch);
    }
    if (player.isPlaying) {
      player.play(player.getCurrentPlayhead()).catch(() => {});
    }
  }

  $('tanpura-cue-in').addEventListener('input', () => syncCueState('tanIn'));
  $('tanpura-cue-out').addEventListener('input', () => syncCueState('tanOut'));
  $('tabla-cue-in').addEventListener('input', () => syncCueState('tabIn'));
  $('tabla-cue-out').addEventListener('input', () => syncCueState('tabOut'));

  function setCueAtPlayhead(sliderId, kind) {
    const total = currentTake?.durationSec || 0;
    if (total <= 0) {
      showToast('Record a take first to set timeline cues.');
      return;
    }
    const pct = Math.max(0, Math.min(100, Math.round((player.getCurrentPlayhead() / total) * 100)));
    $(sliderId).value = pct;
    syncCueState(kind);
  }

  $('tanpura-set-in-btn').addEventListener('click', () => setCueAtPlayhead('tanpura-cue-in', 'tanIn'));
  $('tanpura-set-out-btn').addEventListener('click', () => setCueAtPlayhead('tanpura-cue-out', 'tanOut'));
  $('tabla-set-in-btn').addEventListener('click', () => setCueAtPlayhead('tabla-cue-in', 'tabIn'));
  $('tabla-set-out-btn').addEventListener('click', () => setCueAtPlayhead('tabla-cue-out', 'tabOut'));

  // Noise Removal toggle
  const noiseToggle = $('noise-toggle');
  function toggleNoiseRemoval() {
    const next = !player.state.noiseRemoval;
    setToggleState(noiseToggle, next);
    player.updateEditState({ noiseRemoval: next });
  }
  $('noise-card-row').addEventListener('click', (e) => {
    if (e.target !== noiseToggle && !noiseToggle.contains(e.target)) {
      toggleNoiseRemoval();
    }
  });
  noiseToggle.addEventListener('click', toggleNoiseRemoval);

  // Studio Presets
  document.querySelectorAll('.preset-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = btn.dataset.preset;
      setPillGroupActive('.preset-pill', 'preset', preset);
      player.updateEditState({ preset });
    });
  });

  // Live Stem Mix Balance
  $('mic-stem-slider').addEventListener('input', (e) => {
    const val = Number(e.target.value);
    $('mic-stem-readout').textContent = `${val}%`;
    player.updateEditState({ micVolume: val });
  });

  $('acc-stem-slider').addEventListener('input', (e) => {
    const val = Number(e.target.value);
    $('acc-stem-readout').textContent = `${val}%`;
    player.updateEditState({ accVolume: val });
  });

  function setMicSyncOffset(ms) {
    const clamped = Math.max(-300, Math.min(300, Number(ms) || 0));
    $('mic-offset-slider').value = clamped;
    $('mic-offset-readout').textContent = `${clamped > 0 ? '+' : ''}${clamped} ms`;
    player.updateEditState({ micOffsetMs: clamped });
  }

  $('mic-offset-slider').addEventListener('input', (e) => {
    setMicSyncOffset(e.target.value);
  });

  $('bt-offset-chip').addEventListener('click', () => {
    setMicSyncOffset(-140);
    showToast('Applied -140 ms Bluetooth sync offset');
  });

  $('new-take-btn').addEventListener('click', () => {
    switchTab('record');
    if (captureMode === 'video') {
      setCaptureMode('video');
    }
  });

  // --- Export & Share Sheet ---
  const exportBackdrop = $('export-backdrop');
  const progressWrap = $('export-progress-wrap');
  const progressBar = $('export-progress-bar');
  const progressStatus = $('export-status-text');
  const progressPct = $('export-pct-text');

  function openExportSheet() {
    if (!currentTake || currentTake.micSamples.length === 0) {
      showToast('Record a take before exporting.');
      return;
    }
    const bounds = player.getTrimBounds();
    const lenStr = formatTime(bounds.endSec - bounds.startSec);
    $('export-take-summary').textContent = `${currentTake.title} • ${player.state.preset} • ${lenStr}`;
    progressWrap.hidden = true;
    progressBar.style.width = '0%';
    exportBackdrop.hidden = false;
  }

  $('export-btn').addEventListener('click', openExportSheet);
  $('export-close-btn').addEventListener('click', () => { exportBackdrop.hidden = true; });
  exportBackdrop.addEventListener('click', (e) => {
    if (e.target === exportBackdrop) exportBackdrop.hidden = true;
  });

  document.querySelectorAll('.export-format-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      exportFormat = btn.dataset.format;
      setPillGroupActive('.export-format-btn', 'format', exportFormat);
    });
  });

  async function runExport(action) {
    if (!currentTake) return;
    $('export-download-btn').disabled = true;
    $('export-share-btn').disabled = true;
    progressWrap.hidden = false;

    try {
      const res = await exportTakeMaster({
        take: currentTake,
        editState: { ...player.state, lutId: activeLutId, lutIntensity: activeLutIntensity },
        accompanimentEngine: accompaniment,
        format: exportFormat,
        action,
        onProgress: (pct, msg) => {
          progressBar.style.width = `${pct}%`;
          progressPct.textContent = `${pct}%`;
          progressStatus.textContent = msg;
        },
      });
      showToast(res.native ? `Saved ${res.filename}` : `Exported ${res.filename}`);
      setTimeout(() => { exportBackdrop.hidden = true; }, 650);
    } catch (err) {
      showToast(`Export failed: ${err.message || err}`);
    } finally {
      $('export-download-btn').disabled = false;
      $('export-share-btn').disabled = false;
    }
  }

  $('export-download-btn').addEventListener('click', () => runExport('download'));
  $('export-share-btn').addEventListener('click', () => runExport('share'));

  // Initial sync
  syncAccompanimentUI();
  renderRecordState();
})();
