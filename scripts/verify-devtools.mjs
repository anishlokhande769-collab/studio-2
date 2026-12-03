import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

const root = process.cwd();
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.cube': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const relPath = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const fullPath = path.resolve(root, relPath);
  if (!fullPath.startsWith(root) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = path.extname(fullPath);
  res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' });
  fs.createReadStream(fullPath).pipe(res);
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}/`;

const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio2-cdp-'));
const debugPort = 9224;

const chrome = spawn(chromePath, [
  '--headless=new',
  `--remote-debugging-port=${debugPort}`,
  `--user-data-dir=${userDataDir}`,
  '--no-first-run',
  '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  baseUrl,
], { stdio: 'ignore' });

async function waitForCdpTarget() {
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
      const targets = await res.json();
      const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Timed out waiting for Chrome DevTools target');
}

let ws;
try {
  const wsUrl = await waitForCdpTarget();
  ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  const consoleErrors = [];
  const exceptions = [];

  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
    } else if (msg.method === 'Runtime.exceptionThrown') {
      exceptions.push(msg.params.exceptionDetails.text || 'Uncaught exception');
    }
  });

  const cdp = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

  await cdp('Runtime.enable');
  await cdp('Page.enable');
  await cdp('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
  });

  await new Promise((r) => setTimeout(r, 600));

  const evalJs = async (expression) => {
    const res = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) {
      throw new Error(`Eval failed: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`);
    }
    return res.result.value;
  };

  const report = await evalJs(`(() => {
    const summary = {};
    summary.title = document.title;
    summary.bg = getComputedStyle(document.body).backgroundColor;
    summary.mobileOverflow = document.documentElement.scrollWidth > window.innerWidth;
    const headerCS = getComputedStyle(document.querySelector('.studio-header'));
    summary.headerPosition = headerCS.position;
    summary.headerBg = headerCS.backgroundColor;
    summary.headerZ = Number(headerCS.zIndex);
    const liveStage = document.getElementById('video-preview-wrap').querySelector('.video-stage');
    const liveCanvasEl = document.getElementById('live-lut-canvas');
    const liveCanvasCS = getComputedStyle(liveCanvasEl);
    summary.liveCanvasDisplay = liveCanvasCS.display;
    summary.stageAspectDefault = getComputedStyle(liveStage).aspectRatio;

    // Test pure auto-detect read-only Audio Route pill (tapping must NOT switch or toast)
    const routePill = document.getElementById('audio-route-pill');
    const routeLabel = document.getElementById('output-status-label');
    summary.routePillTag = routePill.tagName;
    summary.routeLabel = routeLabel.textContent.trim();
    summary.bleedCaption = document.getElementById('bleed-status-note').textContent.trim();
    routePill.click();
    summary.routeLabelAfterClick = routeLabel.textContent.trim();
    summary.routeTapToast = document.getElementById('studio-toast').textContent.trim();

    // Check capture mode bar & video LUT UI presence
    summary.hasCaptureModes = Boolean(document.getElementById('capture-mode-group') && document.getElementById('mode-audio-btn') && document.getElementById('mode-video-btn'));
    summary.hasLutCanvases = Boolean(document.getElementById('live-lut-canvas') && document.getElementById('edit-lut-canvas'));
    summary.liveLutChipCount = document.querySelectorAll('.live-lut-pill').length;
    summary.editLutChipCount = document.querySelectorAll('.edit-lut-pill').length;
    summary.hasVideoExportOption = Boolean(document.getElementById('export-format-video'));

    // Check inline SVGs render with non-zero bounding boxes on visible elements
    const visibleSvgs = Array.from(document.querySelectorAll('#panel-record svg.studio-icon, header svg.studio-icon'))
      .filter((s) => !s.closest('[hidden]'));
    summary.visibleSvgCount = visibleSvgs.length;
    summary.allVisibleSvgsSized = visibleSvgs.every((s) => {
      const r = s.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });

    // Test Record Tab: Tanpura controls
    document.querySelector('.sa-pill[data-note="D#"]').click();
    document.getElementById('cents-plus').click();
    document.querySelector('.string-pill[data-string="Ma"]').click();
    const tVol = document.getElementById('tanpura-vol');
    tVol.value = '80';
    tVol.dispatchEvent(new Event('input', { bubbles: true }));
    summary.tanpuraSummary = document.getElementById('tanpura-summary').textContent.trim();

    // Test Tabla controls
    document.querySelector('.taal-pill[data-taal="Rupak"]').click();
    const laya = document.getElementById('laya-slider');
    laya.value = '112';
    laya.dispatchEvent(new Event('input', { bubbles: true }));
    summary.tablaSummary = document.getElementById('tabla-summary').textContent.trim();

    // Test Metronome controls & beat dots (Record tab)
    document.getElementById('metro-beats-plus').click();
    const metroBpm = document.getElementById('metro-bpm-slider');
    metroBpm.value = '128';
    metroBpm.dispatchEvent(new Event('input', { bubbles: true }));
    const metroVol = document.getElementById('metro-vol-slider');
    metroVol.value = '145';
    metroVol.dispatchEvent(new Event('input', { bubbles: true }));
    summary.metroSummary = document.getElementById('metro-summary').textContent.trim();
    summary.metroDotCount = document.getElementById('metro-beat-dots').children.length;

    // Toggle Tanpura & Tabla power off then back on
    document.getElementById('tanpura-toggle').click();
    summary.tanpuraDimmed = document.getElementById('tanpura-controls').classList.contains('is-dimmed');
    document.getElementById('tanpura-toggle').click();

    // Switch to Edit & Polish tab
    document.getElementById('tab-edit').click();
    summary.editVisible = !document.getElementById('panel-edit').hidden;
    summary.recordHidden = document.getElementById('panel-record').hidden;

    // Test Noise removal toggle, 5 presets, trim handles, stem sliders, post-take accompaniment
    document.getElementById('noise-toggle').click();
    summary.noiseAfterToggle = document.getElementById('noise-toggle').getAttribute('aria-checked');
    document.getElementById('noise-toggle').click();

    const presetNames = ['Raw Acoustic', 'Intimate Baithak', 'Concert Hall', 'Crisp Bansuri', 'Warm Classical Vocal'];
    presetNames.forEach((name) => {
      document.querySelector('.preset-pill[data-preset="' + name + '"]').click();
    });
    summary.activePreset = document.querySelector('.preset-pill[aria-pressed="true"]').dataset.preset;

    const trimStart = document.getElementById('trim-start');
    trimStart.value = '15';
    trimStart.dispatchEvent(new Event('input', { bubbles: true }));
    const trimEnd = document.getElementById('trim-end');
    trimEnd.value = '85';
    trimEnd.dispatchEvent(new Event('input', { bubbles: true }));
    summary.trimMasks = [
      document.getElementById('trim-left-mask').style.width,
      document.getElementById('trim-right-mask').style.width,
    ];

    // Test Record Mic Gain (>100%) slider
    const micInGain = document.getElementById('mic-input-gain');
    summary.defaultMicInputGain = micInGain.value;
    micInGain.value = '280';
    micInGain.dispatchEvent(new Event('input', { bubbles: true }));
    summary.micInputGainReadout = document.getElementById('mic-input-gain-readout').textContent.trim();

    const micSlider = document.getElementById('mic-stem-slider');
    micSlider.value = '250';
    micSlider.dispatchEvent(new Event('input', { bubbles: true }));
    const accSlider = document.getElementById('acc-stem-slider');
    accSlider.value = '160';
    accSlider.dispatchEvent(new Event('input', { bubbles: true }));
    summary.stemReadouts = [
      document.getElementById('mic-stem-readout').textContent.trim(),
      document.getElementById('acc-stem-readout').textContent.trim(),
    ];

    // Post-take accompaniment editability + bidirectional volume sync (>100%)
    const editSa = document.getElementById('edit-sa-select');
    editSa.value = 'G';
    editSa.dispatchEvent(new Event('change', { bubbles: true }));
    summary.syncedRecordSummary = document.getElementById('tanpura-summary').textContent.trim();

    const editTanpuraVol = document.getElementById('edit-tanpura-vol');
    editTanpuraVol.value = '165';
    editTanpuraVol.dispatchEvent(new Event('input', { bubbles: true }));
    summary.syncedRecordTanpuraVol = document.getElementById('tanpura-vol').value;

    const editTablaVol = document.getElementById('edit-tabla-vol');
    editTablaVol.value = '180';
    editTablaVol.dispatchEvent(new Event('input', { bubbles: true }));
    summary.syncedRecordTablaVol = document.getElementById('tabla-vol').value;

    const editMetroVol = document.getElementById('edit-metro-vol');
    editMetroVol.value = '135';
    editMetroVol.dispatchEvent(new Event('input', { bubbles: true }));
    summary.syncedRecordMetroVol = document.getElementById('metro-vol-slider').value;

    // Test Mic Sync Offset slider (-300..300 ms, step 5) & Tanpura/Tabla cue sliders
    const offsetSlider = document.getElementById('mic-offset-slider');
    offsetSlider.value = '-140';
    offsetSlider.dispatchEvent(new Event('input', { bubbles: true }));
    summary.micOffsetReadout = document.getElementById('mic-offset-readout').textContent.trim();

    const tCueIn = document.getElementById('tanpura-cue-in');
    const tCueOut = document.getElementById('tanpura-cue-out');
    summary.hasCueControls = Boolean(
      tCueIn &&
      tCueOut &&
      document.getElementById('tabla-cue-in') &&
      document.getElementById('tabla-cue-out') &&
      document.getElementById('tanpura-set-in-btn') &&
      document.getElementById('tabla-set-out-btn')
    );
    tCueIn.value = '15';
    tCueIn.dispatchEvent(new Event('input', { bubbles: true }));
    tCueOut.value = '85';
    tCueOut.dispatchEvent(new Event('input', { bubbles: true }));
    summary.tanpuraCueReadout = document.getElementById('tanpura-cue-in-time').textContent.trim() + '-' + document.getElementById('tanpura-cue-out-time').textContent.trim();

    // Test Export & Share Sheet UI (click without take shows toast cleanly without errors)
    document.getElementById('export-btn').click();
    summary.toastText = document.getElementById('studio-toast').textContent.trim();

    return summary;
  })()`);

  // Also test real sample loading + live gain nodes (>100%) + WebGL LUT loading + cue-window mixdown
  const audioExportOk = await evalJs(`(async () => {
    const { AccompanimentEngine } = await import('/src/audio/accompaniment-engine.js');
    const { normalizeTakeSamples } = await import('/src/audio/capture-engine.js');
    const { renderMasterMixdown, encodeWav24, encodeMp3, writeBlobChunked } = await import('/src/native/export-bridge.js');
    const { LutRenderer, LUT_PRESETS } = await import('/src/video/lut-engine.js');
    const acc = new AccompanimentEngine({
      sa: 'C#',
      taal: 'Teentaal',
      bpm: 96,
      metroOn: true,
      metroBpm: 120,
      metroBeatsPerBar: 4,
      metroVol: 110,
      tanpuraCueInSec: 0.1,
      tanpuraCueOutSec: 0.8,
      tablaCueInSec: 0.2,
      tablaCueOutSec: 0.9,
    });
    await acc.loadSamples();
    acc.setTanpuraVolume(150);
    acc.setTablaVolume(175);
    const sr = 48000;
    const raw = new Float32Array(sr);
    for (let i = 0; i < sr; i += 1) {
      raw[i] = Math.sin((2 * Math.PI * 330 * i) / sr) * 0.11;
    }
    const samples = normalizeTakeSamples(raw);
    let normPeak = 0;
    for (let i = 0; i < samples.length; i += 1) {
      if (Math.abs(samples[i]) > normPeak) normPeak = Math.abs(samples[i]);
    }
    const take = {
      id: 't1',
      title: 'Take 01',
      sampleRate: sr,
      micSamples: samples,
      durationSec: 1.0,
      outputRoute: 'Bluetooth',
      accompanimentMeta: acc.getParams(),
    };
    const buf = await renderMasterMixdown(take, {
      noiseRemoval: true,
      preset: 'Intimate Baithak',
      trimStartPct: 0,
      trimEndPct: 100,
      micVolume: 220,
      accVolume: 140,
      micOffsetMs: -140,
    }, acc);
    const wav = encodeWav24(buf);
    const mp3 = encodeMp3(buf);
    const dummyCanvas = document.createElement('canvas');
    dummyCanvas.width = 64;
    dummyCanvas.height = 64;
    const lutRenderer = new LutRenderer(dummyCanvas);
    await lutRenderer.preloadAllLuts();
    await lutRenderer.setLut('Golden_Baithak');
    lutRenderer.setIntensity(100);
    // Verify WebGL canvas matches incoming frame dimensions & grades 100% uniformly with zero 50/50 split seam
    const texSrc = document.createElement('canvas');
    texSrc.width = 16;
    texSrc.height = 9;
    const tCtx = texSrc.getContext('2d');
    tCtx.fillStyle = '#808080';
    tCtx.fillRect(0, 0, 16, 9);
    Object.defineProperties(texSrc, {
      readyState: { value: 4 },
      videoWidth: { value: 1920 },
      videoHeight: { value: 1080 },
    });
    lutRenderer.renderFrame(texSrc);
    const gl = lutRenderer.gl;
    const leftPx = new Uint8Array(4);
    const rightPx = new Uint8Array(4);
    gl.readPixels(Math.floor(1920 * 0.25), Math.floor(1080 * 0.5), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, leftPx);
    gl.readPixels(Math.floor(1920 * 0.75), Math.floor(1080 * 0.5), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rightPx);

    // Verify 512 KB chunked streaming writeFile + appendFile preserves exact binary bytes
    const rawBytes = new Uint8Array(1200000);
    for (let i = 0; i < rawBytes.length; i += 1) rawBytes[i] = (i * 31) & 0xff;
    const ops = [];
    const mockFs = {
      writeFile: async ({ data }) => { ops.push({ op: 'write', b64: data }); return { uri: 'file:///mock.mp4' }; },
      appendFile: async ({ data }) => { ops.push({ op: 'append', b64: data }); },
    };
    const chunkedRes = await writeBlobChunked({
      Filesystem: mockFs,
      blob: new Blob([rawBytes], { type: 'video/mp4' }),
      path: 'Studio2/mock.mp4',
      directory: 'DOCUMENTS',
    });
    const decodedParts = ops.map((o) => {
      const bin = atob(o.b64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) arr[i] = bin.charCodeAt(i);
      return arr;
    });
    const totalDecoded = decodedParts.reduce((s, a) => s + a.length, 0);
    const matchesEnds = decodedParts[0][0] === rawBytes[0] &&
      decodedParts[decodedParts.length - 1][decodedParts[decodedParts.length - 1].length - 1] === rawBytes[rawBytes.length - 1];

    return {
      loadedSamples: acc.buffers.size,
      hasGainNodes: Boolean(acc.tanpuraGainNode && acc.tablaGainNode),
      tanpuraGainVal: acc.params.tanpuraVol / 100,
      normPeak: Number(normPeak.toFixed(3)),
      channels: buf.numberOfChannels,
      sr: buf.sampleRate,
      wavSize: wav.size,
      mp3Size: mp3.size,
      lutCount: LUT_PRESETS.length,
      parsedLutCount: lutRenderer.parsedLuts.size,
      lutCanvasW: dummyCanvas.width,
      lutCanvasH: dummyCanvas.height,
      leftPx: Array.from(leftPx),
      rightPx: Array.from(rightPx),
      chunkOps: ops.map((o) => o.op),
      totalDecoded,
      chunkedMatches: totalDecoded === rawBytes.length && matchesEnds,
      chunkedUri: chunkedRes.uri,
    };
  })()`);

  // Check Desktop viewport overflow too
  await cdp('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 800,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await new Promise((r) => setTimeout(r, 150));
  const desktopOverflow = await evalJs('document.documentElement.scrollWidth > window.innerWidth');

  assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join('; ')}`);
  assert.equal(exceptions.length, 0, `Uncaught exceptions: ${exceptions.join('; ')}`);
  assert.equal(report.bg, 'rgb(13, 17, 23)');
  assert.equal(report.headerPosition, 'sticky');
  assert.equal(report.headerBg, 'rgb(13, 17, 23)');
  assert.ok(report.headerZ >= 40, 'Sticky header must sit above scrolled cards');
  assert.equal(report.liveCanvasDisplay, 'block');
  assert.equal(report.stageAspectDefault, '3 / 4');
  assert.equal(audioExportOk.lutCanvasW, 1920);
  assert.equal(audioExportOk.lutCanvasH, 1080);
  assert.deepEqual(audioExportOk.leftPx, audioExportOk.rightPx, 'LUT must grade left and right halves identically');
  assert.notDeepEqual(audioExportOk.leftPx.slice(0, 3), [128, 128, 128], 'Golden_Baithak LUT must warm the gray frame');
  assert.ok(report.visibleSvgCount >= 10, 'Expected inline SVGs rendered');
  assert.equal(report.allVisibleSvgsSized, true, 'All visible SVGs must have non-zero dimensions');
  assert.equal(report.routePillTag, 'DIV');
  assert.ok(['Phone Speaker', 'Wired Headset', 'Bluetooth'].includes(report.routeLabel));
  assert.equal(report.routeLabelAfterClick, report.routeLabel);
  assert.equal(report.bleedCaption, '48 kHz Built-in Mic');
  assert.equal(report.hasCaptureModes, true);
  assert.equal(report.hasLutCanvases, true);
  assert.equal(report.liveLutChipCount, 6);
  assert.equal(report.editLutChipCount, 6);
  assert.equal(report.hasVideoExportOption, true);
  assert.equal(report.metroSummary, '128 BPM • 5/4');
  assert.equal(report.metroDotCount, 5);
  assert.equal(report.mobileOverflow, false, 'Mobile viewport has horizontal overflow');
  assert.equal(desktopOverflow, false, 'Desktop viewport has horizontal overflow');
  assert.equal(report.tanpuraSummary, 'D# +5ct • Ma');
  assert.equal(report.tablaSummary, 'Rupak • 112 BPM');
  assert.equal(report.tanpuraDimmed, true);
  assert.equal(report.editVisible, true);
  assert.equal(report.recordHidden, true);
  assert.equal(report.noiseAfterToggle, 'false');
  assert.equal(report.activePreset, 'Warm Classical Vocal');
  assert.deepEqual(report.trimMasks, ['15%', '15%']);
  assert.equal(report.defaultMicInputGain, '220');
  assert.equal(report.micInputGainReadout, '280%');
  assert.deepEqual(report.stemReadouts, ['250%', '160%']);
  assert.equal(report.syncedRecordSummary, 'G +5ct • Ma');
  assert.equal(report.syncedRecordTanpuraVol, '165');
  assert.equal(report.syncedRecordTablaVol, '180');
  assert.equal(report.syncedRecordMetroVol, '135');
  assert.equal(report.micOffsetReadout, '-140 ms');
  assert.equal(report.hasCueControls, true);
  assert.equal(typeof report.tanpuraCueReadout, 'string');
  assert.equal(report.toastText, 'Record a take before exporting.');
  assert.equal(audioExportOk.loadedSamples, 28);
  assert.equal(audioExportOk.hasGainNodes, true);
  assert.equal(audioExportOk.tanpuraGainVal, 1.5);
  assert.ok(audioExportOk.normPeak >= 0.5, 'Normalized buffer peak must be >= 0.5');
  assert.equal(audioExportOk.channels, 2);
  assert.equal(audioExportOk.sr, 48000);
  assert.ok(audioExportOk.wavSize > 44);
  assert.ok(audioExportOk.mp3Size > 1000);
  assert.equal(audioExportOk.lutCount, 6);
  assert.equal(audioExportOk.parsedLutCount, 6);
  assert.deepEqual(audioExportOk.chunkOps, ['write', 'append', 'append']);
  assert.equal(audioExportOk.chunkedMatches, true);
  assert.equal(audioExportOk.chunkedUri, 'file:///mock.mp4');

  console.log('Chrome DevTools verification PASSED:', JSON.stringify({ ...report, desktopOverflow, audioExportOk }));
} finally {
  try { ws?.close(); } catch {}
  try { chrome.kill(); } catch {}
  server.close();
  await new Promise((r) => setTimeout(r, 250));
  try { fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
}
