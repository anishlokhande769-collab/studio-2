// Hardware-Accelerated WebGL 3D .cube LUT Engine (WebGL2 TEXTURE_3D with WebGL1 2D-Atlas fallback)

export const LUT_PRESETS = [
  { id: 'Natural_Rec709', name: 'Natural Rec.709', file: 'assets/luts/Natural_Rec709.cube' },
  { id: 'Golden_Baithak', name: 'Golden Baithak', file: 'assets/luts/Golden_Baithak.cube' },
  { id: 'Kodak_Portra_400', name: 'Kodak Portra 400', file: 'assets/luts/Kodak_Portra_400.cube' },
  { id: 'Fuji_Eterna_Cinema', name: 'Fuji Eterna Cinema', file: 'assets/luts/Fuji_Eterna_Cinema.cube' },
  { id: 'Teal_Amber_Stage', name: 'Teal & Amber Stage', file: 'assets/luts/Teal_Amber_Stage.cube' },
  { id: 'Classic_Noir_BW', name: 'Classic Noir B&W', file: 'assets/luts/Classic_Noir_BW.cube' },
];

/** Parse Adobe .cube 3D LUT text into { size, data: Uint8Array (RGBA8) }. */
export function parseCubeLut(text) {
  let size = 17;
  const rows = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('TITLE') || line.startsWith('DOMAIN_')) {
      continue;
    }
    if (line.startsWith('LUT_3D_SIZE')) {
      size = parseInt(line.split(/\s+/)[1], 10) || 17;
      continue;
    }
    const parts = line.split(/\s+/);
    if (parts.length >= 3) {
      const r = Number(parts[0]);
      const g = Number(parts[1]);
      const b = Number(parts[2]);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        rows.push(r, g, b);
      }
    }
  }

  const expected = size * size * size;
  if (rows.length < expected * 3) {
    throw new Error(`Invalid .cube LUT: expected ${expected} RGB entries, got ${rows.length / 3}`);
  }

  const data = new Uint8Array(expected * 4);
  for (let i = 0; i < expected; i += 1) {
    data[i * 4] = Math.max(0, Math.min(255, Math.round(rows[i * 3] * 255)));
    data[i * 4 + 1] = Math.max(0, Math.min(255, Math.round(rows[i * 3 + 1] * 255)));
    data[i * 4 + 2] = Math.max(0, Math.min(255, Math.round(rows[i * 3 + 2] * 255)));
    data[i * 4 + 3] = 255;
  }
  return { size, data };
}

const VERT_WEBGL2 = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = vec2((a_pos.x + 1.0) * 0.5, 1.0 - (a_pos.y + 1.0) * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAG_WEBGL2 = `#version 300 es
precision highp float;
precision highp sampler3D;
uniform sampler2D u_tex;
uniform sampler3D u_lut;
uniform float u_intensity;
uniform float u_lutSize;
uniform float u_mirror;
in vec2 v_uv;
out vec4 outColor;
void main() {
  vec2 uv = vec2(u_mirror > 0.5 ? 1.0 - v_uv.x : v_uv.x, v_uv.y);
  vec4 src = texture(u_tex, uv);
  vec3 scale = vec3((u_lutSize - 1.0) / u_lutSize);
  vec3 offset = vec3(0.5 / u_lutSize);
  vec3 graded = texture(u_lut, clamp(src.rgb, 0.0, 1.0) * scale + offset).rgb;
  outColor = vec4(mix(src.rgb, graded, u_intensity), src.a);
}`;

const VERT_WEBGL1 = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = vec2((a_pos.x + 1.0) * 0.5, 1.0 - (a_pos.y + 1.0) * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAG_WEBGL1 = `
precision mediump float;
uniform sampler2D u_tex;
uniform sampler2D u_lutAtlas;
uniform float u_intensity;
uniform float u_lutSize;
uniform float u_mirror;
varying vec2 v_uv;
vec3 sampleLutAtlas(vec3 color) {
  float N = u_lutSize;
  float slice = clamp(color.b, 0.0, 1.0) * (N - 1.0);
  float s0 = floor(slice);
  float s1 = min(N - 1.0, s0 + 1.0);
  float frac = slice - s0;
  float rgScale = (N - 1.0) / N;
  float u0 = (s0 + color.r * rgScale + 0.5 / N) / N;
  float u1 = (s1 + color.r * rgScale + 0.5 / N) / N;
  float v = color.g * rgScale + 0.5 / N;
  vec3 c0 = texture2D(u_lutAtlas, vec2(u0, v)).rgb;
  vec3 c1 = texture2D(u_lutAtlas, vec2(u1, v)).rgb;
  return mix(c0, c1, frac);
}
void main() {
  vec2 uv = vec2(u_mirror > 0.5 ? 1.0 - v_uv.x : v_uv.x, v_uv.y);
  vec4 src = texture2D(u_tex, uv);
  vec3 graded = sampleLutAtlas(clamp(src.rgb, 0.0, 1.0));
  gl_FragColor = vec4(mix(src.rgb, graded, u_intensity), src.a);
}`;

export class LutRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.gl = null;
    this.isWebGL2 = false;
    this.program = null;
    this.videoTex = null;
    this.lutTex = null;

    this.parsedLuts = new Map();
    this.activeLutId = 'Golden_Baithak';
    this.activeLutSize = 17;
    this.intensity = 0.85;
    this.mirror = false;
    this.rafId = null;

    this._initGL();
  }

  _initGL() {
    if (!this.canvas) return;
    let gl = this.canvas.getContext('webgl2', { preserveDrawingBuffer: true, alpha: false });
    if (gl) {
      this.isWebGL2 = true;
    } else {
      gl = this.canvas.getContext('webgl', { preserveDrawingBuffer: true, alpha: false });
      this.isWebGL2 = false;
    }
    if (!gl) return;
    this.gl = gl;

    const vsSrc = this.isWebGL2 ? VERT_WEBGL2 : VERT_WEBGL1;
    const fsSrc = this.isWebGL2 ? FRAG_WEBGL2 : FRAG_WEBGL1;

    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(sh) || 'Shader compile failed');
      }
      return sh;
    };

    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSrc));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSrc));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) || 'Program link failed');
    }
    gl.useProgram(prog);
    this.program = prog;

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const posLoc = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    this.videoTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.videoTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    this.lutTex = gl.createTexture();
    this._uploadIdentityLut();
  }

  _uploadIdentityLut() {
    const N = 17;
    const data = new Uint8Array(N * N * N * 4);
    let idx = 0;
    for (let b = 0; b < N; b += 1) {
      for (let g = 0; g < N; g += 1) {
        for (let r = 0; r < N; r += 1) {
          data[idx++] = Math.round((r / (N - 1)) * 255);
          data[idx++] = Math.round((g / (N - 1)) * 255);
          data[idx++] = Math.round((b / (N - 1)) * 255);
          data[idx++] = 255;
        }
      }
    }
    this._uploadLutData({ size: N, data });
  }

  _uploadLutData({ size, data }) {
    const gl = this.gl;
    if (!gl || !this.lutTex) return;
    this.activeLutSize = size;

    if (this.isWebGL2) {
      gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA, size, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    } else {
      // Pack 3D slices horizontally into (size*size) x size 2D atlas for WebGL1
      const atlas = new Uint8Array(size * size * size * 4);
      const atlasW = size * size;
      for (let z = 0; z < size; z += 1) {
        for (let y = 0; y < size; y += 1) {
          for (let x = 0; x < size; x += 1) {
            const srcIdx = ((z * size + y) * size + x) * 4;
            const dstIdx = (y * atlasW + (z * size + x)) * 4;
            atlas[dstIdx] = data[srcIdx];
            atlas[dstIdx + 1] = data[srcIdx + 1];
            atlas[dstIdx + 2] = data[srcIdx + 2];
            atlas[dstIdx + 3] = 255;
          }
        }
      }
      gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, atlasW, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
    }
  }

  async preloadAllLuts() {
    await Promise.all(
      LUT_PRESETS.map(async (preset) => {
        if (this.parsedLuts.has(preset.id)) return;
        const res = await fetch(preset.file);
        if (!res.ok) throw new Error(`Failed to load LUT ${preset.file}`);
        this.parsedLuts.set(preset.id, parseCubeLut(await res.text()));
      })
    );
    if (this.parsedLuts.has(this.activeLutId)) {
      this._uploadLutData(this.parsedLuts.get(this.activeLutId));
    }
  }

  async setLut(lutId) {
    this.activeLutId = lutId;
    if (!this.parsedLuts.has(lutId)) {
      const preset = LUT_PRESETS.find((p) => p.id === lutId);
      if (preset) {
        const res = await fetch(preset.file);
        if (res.ok) {
          this.parsedLuts.set(lutId, parseCubeLut(await res.text()));
        }
      }
    }
    const parsed = this.parsedLuts.get(lutId);
    if (parsed) this._uploadLutData(parsed);
  }

  setIntensity(pct) {
    this.intensity = Math.max(0, Math.min(1, Number(pct) / 100));
  }

  setMirror(mirror) {
    this.mirror = Boolean(mirror);
  }

  renderFrame(videoEl) {
    const gl = this.gl;
    if (!gl || !this.program || !videoEl || videoEl.readyState < 2) return;

    const rawW = videoEl.videoWidth || 1920;
    const rawH = videoEl.videoHeight || 1080;
    // Preserve native portrait/landscape ratio up to Full-HD 1080p
    const longMax = 1920;
    const shortMax = 1080;
    const rawLong = Math.max(rawW, rawH);
    const rawShort = Math.min(rawW, rawH);
    const scale = Math.min(1, longMax / rawLong, shortMax / rawShort);
    const vw = Math.max(2, Math.round(rawW * scale));
    const vh = Math.max(2, Math.round(rawH * scale));
    if (this.canvas.width !== vw || this.canvas.height !== vh) {
      this.canvas.width = vw;
      this.canvas.height = vh;
    }

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.program);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.videoTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, videoEl);
    gl.uniform1i(gl.getUniformLocation(this.program, 'u_tex'), 0);

    gl.activeTexture(gl.TEXTURE1);
    if (this.isWebGL2) {
      gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
      gl.uniform1i(gl.getUniformLocation(this.program, 'u_lut'), 1);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
      gl.uniform1i(gl.getUniformLocation(this.program, 'u_lutAtlas'), 1);
    }

    gl.uniform1f(gl.getUniformLocation(this.program, 'u_intensity'), this.intensity);
    gl.uniform1f(gl.getUniformLocation(this.program, 'u_lutSize'), this.activeLutSize);
    gl.uniform1f(gl.getUniformLocation(this.program, 'u_mirror'), this.mirror ? 1.0 : 0.0);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  startLoop(videoEl) {
    this.stopLoop();
    const tick = () => {
      this.renderFrame(videoEl);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stopLoop() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }
}
