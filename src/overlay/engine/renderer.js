// WebGL2 renderer. Windows are drawn as depth-only occluders, so snow on a window that sits behind
// another window is hidden exactly where it should be – with one draw call and no CPU clipping.
import { compile, OCC_VS, OCC_FS, PILE_VS, PILE_FS, SPRITE_VS, SPRITE_FS, FROST_VS, FROST_FS, FROST_CACHE_VS, FROST_CACHE_FS, DOCK_FS } from './gl.js';
import { buildAtlas } from './atlas.js';
import { T } from './particles.js';
import { winterSprites } from './winterSprites.js';
import { inkTilePainter } from './dodoArt.js';
import { crustHeight } from './snowSurface.js';
import { CELL } from './roofs.js';

const SPRITE_FLOATS = 14;
const PILE_FLOATS = 7;
const FEATHER = 2.6;   // DIP above the crust reserved for AA + halo
const SHADOW = 6;      // DIP below the ledge for the contact shadow
// 霜花离屏缓存：霜量变化超过该值或距上次重画超过该秒数时刷新，其余帧只合成缓存纹理。
const FROST_REFRESH_AMOUNT = 0.004;
const FROST_REFRESH_INTERVAL = 0.25;

// FROST_FS 的 fbm 非负。角半径最多增加 0.5 × 0.14，边宽最多增加
// 0.5 × 0.025 + 0.004。外扩一像素给浮点取整，保留原着色器和整幅视口。
// 返回需要绘制的互不重叠矩形；角部超出半屏时返回 null（整幅绘制）。
export function frostRects(clip, amount) {
  const m = clip ? Math.min(clip.w, clip.h) : 0;
  const edge = Math.ceil(m * (amount * 0.035 + 0.0165)) + 1;
  const corner = Math.ceil(m * (amount * 0.36 + 0.07)) + 1;
  if (corner * 2 >= m) return null;
  // 四条边和四个角互不重叠，避免重复混合半透明霜花。裁剪在片元着色前完成。
  const { x, y, w, h } = clip;
  const side = corner - edge;
  return [
    [x, y, w, edge],
    [x, y + h - edge, w, edge],
    [x, y + edge, edge, h - 2 * edge],
    [x + w - edge, y + edge, edge, h - 2 * edge],
    [x + edge, y + edge, side, side],
    [x + w - corner, y + edge, side, side],
    [x + edge, y + h - corner, side, side],
    [x + w - corner, y + h - corner, side, side],
  ];
}

export function drawFrost(gl, clip, amount) {
  const rects = frostRects(clip, amount);
  if (!rects) {
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return;
  }
  for (const [x, y, w, h] of rects) {
    gl.scissor(x, y, w, h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}

export class SpriteBatch {
  constructor(cap) {
    this.cap = cap;
    this.data = new Float32Array(cap * SPRITE_FLOATS);
    this.n = 0;
  }
  reset() { this.n = 0; }
  push(x, y, w, h, rot, z, reg, r, g, b, a) {
    if (this.n >= this.cap) return;
    const d = this.data, o = this.n++ * SPRITE_FLOATS;
    d[o] = x; d[o + 1] = y; d[o + 2] = w; d[o + 3] = h;
    d[o + 4] = rot; d[o + 5] = z;
    d[o + 6] = reg.u0; d[o + 7] = reg.v0; d[o + 8] = reg.u1; d[o + 9] = reg.v1;
    d[o + 10] = r * a; d[o + 11] = g * a; d[o + 12] = b * a; d[o + 13] = a;
  }
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: true, premultipliedAlpha: true, antialias: false, depth: true, stencil: false,
      preserveDrawingBuffer: false, desynchronized: false, powerPreference: 'default',
    });
    if (!gl) throw new Error('WebGL2 unavailable');
    this.gl = gl;
    this.dpr = 1;
    this.W = 1; this.H = 1;
    this.time = 0;
    this.light = 0;

    this.occ = compile(gl, OCC_VS, OCC_FS, 'occ');
    this.pile = compile(gl, PILE_VS, PILE_FS, 'pile');
    this.sprite = compile(gl, SPRITE_VS, SPRITE_FS, 'sprite');
    this.frost = compile(gl, FROST_VS, FROST_FS, 'frost');
    this.frostCacheProg = compile(gl, FROST_CACHE_VS, FROST_CACHE_FS, 'frost-cache');
    this.frostCache = null;
    this.frostCacheFailed = false;
    this.dock = compile(gl, FROST_VS, DOCK_FS, 'dock');

    // atlas
    const { canvas: atlas, regions } = buildAtlas();
    this.reg = regions;
    this.texRegs = [regions.flake, regions.crystal0, regions.crystal1, regions.crystal2, regions.bokeh, regions.clump0, regions.clump1];
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    // unit quad
    this.quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]), gl.STATIC_DRAW);

    // occluders
    this.occData = new Float32Array(3 * 6 * 256);
    this.occBuf = gl.createBuffer();
    this.occVao = gl.createVertexArray();
    gl.bindVertexArray(this.occVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.occBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.occData.byteLength, gl.DYNAMIC_DRAW);
    const la = gl.getAttribLocation(this.occ.p, 'a_pos');
    gl.enableVertexAttribArray(la);
    gl.vertexAttribPointer(la, 3, gl.FLOAT, false, 12, 0);

    // piles
    this.pileData = new Float32Array(PILE_FLOATS * 2 * 4096);
    this.pileBuf = gl.createBuffer();
    this.pileVao = gl.createVertexArray();
    gl.bindVertexArray(this.pileVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.pileBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.pileData.byteLength, gl.DYNAMIC_DRAW);
    const pa = gl.getAttribLocation(this.pile.p, 'a_pos');
    const pd = gl.getAttribLocation(this.pile.p, 'a_data');
    gl.enableVertexAttribArray(pa);
    gl.vertexAttribPointer(pa, 3, gl.FLOAT, false, PILE_FLOATS * 4, 0);
    gl.enableVertexAttribArray(pd);
    gl.vertexAttribPointer(pd, 4, gl.FLOAT, false, PILE_FLOATS * 4, 12);
    this.pileRanges = [];

    // sprites (instanced)
    this.batches = {
      back: new SpriteBatch(4000),
      ledge: new SpriteBatch(512),
      front: new SpriteBatch(9000),
      add: new SpriteBatch(1500),
    };
    this.instBuf = gl.createBuffer();
    this.instCap = 9000;
    this.spriteVao = gl.createVertexArray();
    gl.bindVertexArray(this.spriteVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    const sc = gl.getAttribLocation(this.sprite.p, 'a_corner');
    gl.enableVertexAttribArray(sc);
    gl.vertexAttribPointer(sc, 2, gl.FLOAT, false, 8, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.instCap * SPRITE_FLOATS * 4, gl.DYNAMIC_DRAW);
    const attr = (name, size, off) => {
      const loc = gl.getAttribLocation(this.sprite.p, name);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, SPRITE_FLOATS * 4, off * 4);
      gl.vertexAttribDivisor(loc, 1);
    };
    attr('a_rect', 4, 0);
    attr('a_rotz', 2, 4);
    attr('a_uv', 4, 6);
    attr('a_color', 4, 10);

    // frost
    this.frostVao = gl.createVertexArray();
    gl.bindVertexArray(this.frostVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    const fc = gl.getAttribLocation(this.frost.p, 'a_corner');
    gl.enableVertexAttribArray(fc);
    gl.vertexAttribPointer(fc, 2, gl.FLOAT, false, 8, 0);
    gl.bindVertexArray(null);

    gl.disable(gl.CULL_FACE);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
  }

  ensureFrostCache(w, h) {
    if (this.frostCache && this.frostCache.w === w && this.frostCache.h === h) return this.frostCache;
    this.releaseFrostCache();
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    if (!ok) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(tex);
      this.frostCacheFailed = true;
      return null;
    }
    this.frostCache = { fbo, tex, w, h, key: '', amount: 0, time: -Infinity };
    return this.frostCache;
  }

  releaseFrostCache() {
    const c = this.frostCache;
    if (!c) return;
    this.gl.deleteFramebuffer(c.fbo);
    this.gl.deleteTexture(c.tex);
    this.frostCache = null;
  }

  resize(W, H, dpr) {
    this.W = W; this.H = H; this.dpr = dpr;
    const pw = Math.max(1, Math.round(W * dpr)), ph = Math.max(1, Math.round(H * dpr));
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }
    this.canvas.style.width = W + 'px';
    this.canvas.style.height = H + 'px';
  }

  // ------------------------------------------------------------------ geometry builders
  buildOccluders(windows) {
    const need = windows.length * 18;
    if (need > this.occData.length) this.occData = new Float32Array(need * 2);
    const d = this.occData;
    let o = 0;
    for (const w of windows) {
      const z = 0.02 + Math.min(w.z, 600) * 0.0015;
      const x0 = w.x, y0 = w.y, x1 = w.x + w.w, y1 = w.y + w.h;
      d[o++] = x0; d[o++] = y0; d[o++] = z;
      d[o++] = x1; d[o++] = y0; d[o++] = z;
      d[o++] = x0; d[o++] = y1; d[o++] = z;
      d[o++] = x1; d[o++] = y0; d[o++] = z;
      d[o++] = x1; d[o++] = y1; d[o++] = z;
      d[o++] = x0; d[o++] = y1; d[o++] = z;
    }
    return o / 3;
  }

  buildPiles(roofs) {
    this.pileRanges.length = 0;
    let total = 0;
    for (const r of roofs) if (r.peak > 0.05 || r.spans.some(span => span.plow)) total += r.n * 2;
    if (total * PILE_FLOATS > this.pileData.length) this.pileData = new Float32Array(total * PILE_FLOATS * 1.5 | 0);
    const d = this.pileData;
    let o = 0, v = 0;
    for (const r of roofs) {
      if (!(r.peak > 0.05)) continue;
      let start = v;
      const h = r.h, n = r.n, lumps = r.lumps, drop = r.drop, drips = r.drips;
      const z = r.depth;
      const isWin = r.kind === 'window';
      const endFade = r.radius + 7;
      const W = this.W;
      // skip columns that are off-screen (windows straddling a display edge)
      let i0 = Math.max(0, Math.floor((-r.x - 4) / CELL)), i1 = Math.min(n - 1, Math.ceil((W - r.x + 4) / CELL));
      if (i1 <= i0) continue;
      for (let i = i0; i <= i1; i++) {
        let lx = r.colX(i);
        if (r.dock && i > i0 && drop[i] !== drop[i - 1]) {
          this.pileRanges.push(start, v - start);
          start = v;
        }
        // 两侧在同一横坐标各自封口，圆角端点的雪厚恰好为零。
        if (r.dock) {
          const span = r.spanAt(lx);
          if (i === span.first) lx = span.start;
          else if (i === span.last) lx = span.end;
        }
        const x = r.x + (!isWin && i === n - 1 ? r.w : lx);
        const rim = r.rim && drop[i] !== 0 ? r.rim : null;
        const base = rim ? rim.base(lx) : r.y + drop[i];
        const raw = h[i];
        const height = crustHeight(raw, lumps[i]);
        const hv = rim ? rim.thickness(lx, height) : height;
        const hl = i > 0 ? h[i - 1] - drop[i - 1] : raw - drop[i];
        const hr = i < n - 1 ? h[i + 1] - drop[i + 1] : raw - drop[i];
        const slope = (hr - hl) / (2 * CELL);
        // snow drapes over the front edge of the ledge in rounded lobes
        let ov = 0;
        if (isWin && raw > 0.3) {
          const fade = Math.min(1, lx / endFade, (r.w - lx) / endFade);
          ov = Math.min(raw * 0.4, 6.5) * drips[i] * Math.max(0, fade);
        }
        const th = hv + ov;
        // top vertex (just above the crust)
        d[o++] = x; d[o++] = base - hv - FEATHER; d[o++] = z;
        d[o++] = -FEATHER; d[o++] = th; d[o++] = slope; d[o++] = lx;
        // bottom vertex (below the ledge for the contact shadow)
        d[o++] = x; d[o++] = base + ov + SHADOW; d[o++] = z;
        d[o++] = th + SHADOW; d[o++] = th; d[o++] = slope; d[o++] = lx;
        v += 2;
      }
      this.pileRanges.push(start, v - start);
    }
    return o;
  }

  // ------------------------------------------------------------------ particles → sprites
  buildParticles(P) {
    const { back, front, add } = this.batches;
    const texRegs = this.texRegs;
    const reg = this.reg;
    for (let i = 0; i < P.n; i++) {
      const type = P.type[i];
      const x = P.x[i], y = P.y[i], s = P.size[i];
      switch (type) {
        case T.FAR:
          back.push(x, y, s, s, 0, P.z[i], reg.flake, 1, 1, 1, P.alpha[i]);
          break;
        case T.MID: {
          const t = P.tex[i];
          if (t) front.push(x, y, s, s, P.rot[i], 0, texRegs[t], 1, 1, 1, P.alpha[i]);
          else front.push(x, y, s, s, 0, 0, reg.flake, 1, 1, 1, P.alpha[i]);
          break;
        }
        case T.NEAR:
          front.push(x, y, s, s, 0, 0, reg.bokeh, 1, 1, 1, P.alpha[i]);
          break;
        case T.CLUMP:
          front.push(x, y, s, s, P.rot[i], P.z[i], texRegs[P.tex[i]], 1, 1, 1, 1);
          break;
        case T.POWDER: {
          const k = 1 - P.life[i] / P.max[i];
          front.push(x, y, s, s, 0, P.z[i], reg.flake, 1, 1, 1, P.alpha[i] * k);
          break;
        }
        case T.SMOKE: {
          const k = P.life[i] / P.max[i];
          const sz = s + P.grow[i] * Math.sqrt(k);
          const a = P.alpha[i] * (1 - k) * Math.min(1, k * 8);
          front.push(x, y, sz, sz, P.rot[i], P.z[i], reg.puff, 0.86, 0.88, 0.92, a);
          break;
        }
        case T.SPARK: {
          const k = P.life[i] / P.max[i];
          const a = (1 - k) * (1 - k);
          add.push(x, y, s * (1 - k * 0.5), s * (1 - k * 0.5), P.rot[i] + k, P.z[i], reg.sparkle, 0.85, 0.94, 1, a);
          break;
        }
        default:
      }
    }
  }

  drawBatch(batch) {
    if (!batch.n) return;
    const gl = this.gl;
    if (batch.n > this.instCap) {
      this.instCap = batch.n * 2;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
      gl.bufferData(gl.ARRAY_BUFFER, this.instCap * SPRITE_FLOATS * 4, gl.DYNAMIC_DRAW);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, batch.data, 0, batch.n * SPRITE_FLOATS);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, batch.n);
  }

  /** clip rect (DIP) → device pixels, rounded inward so not a single pixel lands on what it keeps out */
  clipPixels(clip) {
    const cw = this.canvas.width, ch = this.canvas.height;
    const sx = cw / this.W, sy = ch / this.H;
    const x0 = Math.max(0, Math.ceil(clip.x0 * sx - 0.01)), x1 = Math.min(cw, Math.floor(clip.x1 * sx + 0.01));
    const y0 = Math.max(0, Math.ceil(clip.y0 * sy - 0.01)), y1 = Math.min(ch, Math.floor(clip.y1 * sy + 0.01));
    return { x: x0, y: ch - Math.max(y0, y1), w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
  }

  // ------------------------------------------------------------------ frame
  // clip: optional {x0,y0,x1,y1} in DIP. Nothing is drawn outside it (on Windows: the taskbar).
  render({ windows, roofs, ground, plows, P, frost, time, clip, play, dodo }) {
    const gl = this.gl;
    const W = this.W, H = this.H;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.disable(gl.SCISSOR_TEST);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const cp = clip ? this.clipPixels(clip) : null;
    if (cp) {
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(cp.x, cp.y, cp.w, cp.h);
    }

    // 1) occluders → depth only
    const occCount = this.buildOccluders(windows);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    if (occCount) {
      gl.useProgram(this.occ.p);
      gl.uniform2f(this.occ.u.u_res, W, H);
      gl.colorMask(false, false, false, false);
      gl.bindVertexArray(this.occVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.occBuf);
      if (this.occData.byteLength > gl.getBufferParameter(gl.ARRAY_BUFFER, gl.BUFFER_SIZE)) {
        gl.bufferData(gl.ARRAY_BUFFER, this.occData.byteLength, gl.DYNAMIC_DRAW);
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.occData, 0, occCount * 3);
      gl.drawArrays(gl.TRIANGLES, 0, occCount);
      gl.colorMask(true, true, true, true);
    }
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    // 2) sprites: reset batches, fill
    for (const b of Object.values(this.batches)) b.reset();
    this.buildParticles(P);
    if (ground.rim) for (const { slide: s, dir } of ground.rim.sides) {
      if (!s) continue;
      const size = s.radius * 2.6;
      this.batches.front.push(ground.x + s.x, s.y, size, size, dir * s.age * 9, 0, this.texRegs[5], 1, 1, 1, 1);
    }
    if (play) winterSprites(this.batches.ledge, this.reg, play, dodo, time);
    for (const p of plows) p.draw(this.batches.ledge, this.batches.add, this.reg);

    gl.useProgram(this.sprite.p);
    gl.uniform2f(this.sprite.u.u_res, W, H);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    if (play && dodo?.visible && dodo.character !== 'bird') {
      this.paintInk ??= inkTilePainter();
      const bounds = this.paintInk(gl, dodo.inkPose());
      if (dodo.events) dodo.events.ink = bounds;
    }
    gl.uniform1i(this.sprite.u.u_tex, 0);
    gl.bindVertexArray(this.spriteVao);
    this.drawBatch(this.batches.back);

    // 3) snow piles, back-to-front, ground last (it buries everything)
    const ordered = this._ordered || (this._ordered = []);
    ordered.length = 0;
    for (let i = roofs.length - 1; i >= 0; i--) ordered.push(roofs[i]);
    ordered.push(ground);
    const floats = this.buildPiles(ordered);
    if (floats) {
      gl.useProgram(this.pile.p);
      gl.uniform2f(this.pile.u.u_res, W, H);
      gl.uniform1f(this.pile.u.u_px, 1 / this.dpr);
      gl.uniform1f(this.pile.u.u_time, time);
      gl.uniform1f(this.pile.u.u_light, this.light);
      gl.bindVertexArray(this.pileVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.pileBuf);
      if (this.pileData.byteLength > gl.getBufferParameter(gl.ARRAY_BUFFER, gl.BUFFER_SIZE)) {
        gl.bufferData(gl.ARRAY_BUFFER, this.pileData.byteLength, gl.DYNAMIC_DRAW);
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.pileData, 0, floats);
      const rr = this.pileRanges;
      for (let k = 0; k < rr.length; k += 2) gl.drawArrays(gl.TRIANGLE_STRIP, rr[k], rr[k + 1]);
    }

    // 4) plows, then flying snow
    gl.useProgram(this.sprite.p);
    gl.bindVertexArray(this.spriteVao);
    this.drawBatch(this.batches.ledge);
    this.drawBatch(this.batches.front);
    gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.drawBatch(this.batches.add);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    // 5) frost creeping in from the corners (of the clip rect: on Windows it grows from above the taskbar)
    if (frost > 0.004 && (!cp || (cp.w > 0 && cp.h > 0))) {
      gl.disable(gl.DEPTH_TEST);
      const cw = this.canvas.width, ch = this.canvas.height;
      const key = `${cw}x${ch}@${this.dpr}:${cp ? `${cp.x},${cp.y},${cp.w},${cp.h}` : 'full'}`;
      const cache = this.frostCacheFailed ? null : this.ensureFrostCache(cw, ch);
      const drawDirect = () => {
        gl.useProgram(this.frost.p);
        if (cp) {
          gl.viewport(cp.x, cp.y, cp.w, cp.h);
          gl.uniform2f(this.frost.u.u_res, cp.w / this.dpr, cp.h / this.dpr);
        } else gl.uniform2f(this.frost.u.u_res, W, H);
        gl.uniform1f(this.frost.u.u_amount, frost);
        gl.uniform1f(this.frost.u.u_time, time);
        gl.bindVertexArray(this.frostVao);
        drawFrost(gl, cp, frost);
      };
      if (cache) {
        if (cache.key !== key || Math.abs(frost - cache.amount) > FROST_REFRESH_AMOUNT ||
            time - cache.time >= FROST_REFRESH_INTERVAL || time < cache.time) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, cache.fbo);
          gl.clearColor(0, 0, 0, 0);
          const rects = frostRects(cp, frost);
          gl.disable(gl.SCISSOR_TEST);
          if (rects) {
            // 只清掉要重画的裁剪带，避免每帧整幅清空离屏纹理。
            gl.enable(gl.SCISSOR_TEST);
            for (const [x, y, w, h] of rects) {
              gl.scissor(x, y, w, h);
              gl.clear(gl.COLOR_BUFFER_BIT);
            }
          } else {
            gl.clear(gl.COLOR_BUFFER_BIT);
            if (cp) { gl.enable(gl.SCISSOR_TEST); gl.scissor(cp.x, cp.y, cp.w, cp.h); }
          }
          drawDirect();
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          cache.key = key; cache.amount = frost; cache.time = time;
        }
        // 缓存与画布像素一一对应，用同一套 scissor 矩形把缓存纹理按原混合方式合成回来。
        gl.viewport(0, 0, cw, ch);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, cache.tex);
        gl.useProgram(this.frostCacheProg.p);
        gl.uniform1i(this.frostCacheProg.u.u_tex, 0);
        gl.uniform2f(this.frostCacheProg.u.u_size, cw, ch);
        gl.bindVertexArray(this.frostVao);
        drawFrost(gl, cp, frost);
        gl.bindTexture(gl.TEXTURE_2D, this.tex);
      } else {
        drawDirect();
        if (cp) gl.viewport(0, 0, cw, ch);
      }
    }
    gl.bindVertexArray(null);
    // 最后清除 Dock 实体，连同近景雪花、霜花、阴影和跨边精灵一起避让图标。
    if (clip?.dock) {
      const d = clip.dock;
      const sx = this.canvas.width / W, sy = this.canvas.height / H;
      const x = Math.floor(d.x0 * sx), y = Math.ceil(d.y1 * sy);
      const w = Math.max(0, Math.ceil(d.x1 * sx) - x), h = Math.max(0, y - Math.floor(d.y0 * sy));
      gl.scissor(x, this.canvas.height - y, w, h);
      if (ground.rim) {
        gl.disable(gl.DEPTH_TEST);
        gl.viewport(x, this.canvas.height - y, w, h);
        gl.useProgram(this.dock.p);
        gl.uniform2f(this.dock.u.u_res, d.x1 - d.x0, d.y1 - d.y0);
        gl.uniform1f(this.dock.u.u_radius, ground.rim.radius);
        gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
        gl.bindVertexArray(this.frostVao);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.bindVertexArray(null);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      } else gl.clear(gl.COLOR_BUFFER_BIT);
    }
    if (cp) gl.disable(gl.SCISSOR_TEST);
  }
}
