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
    this.inkPainters = new Map();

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
    for (const r of roofs) if (r.peak > 0.05 || r.spans.some(span => span.plow)) total += (r.n + 24) * 2;
    if (total * PILE_FLOATS > this.pileData.length) this.pileData = new Float32Array(total * PILE_FLOATS * 1.5 | 0);
    const d = this.pileData;
    let o = 0, v = 0;
    const emit = (x, topY, botY, ov, slope, lx, z) => {
      const th = Math.max(0, botY - topY) + ov;
      d[o++] = x; d[o++] = topY - FEATHER; d[o++] = z;
      d[o++] = -FEATHER; d[o++] = th; d[o++] = slope; d[o++] = lx;
      d[o++] = x; d[o++] = botY + ov + SHADOW; d[o++] = z;
      d[o++] = th + SHADOW; d[o++] = th; d[o++] = slope; d[o++] = lx;
      v += 2;
    };
    const fillSlopes = (startV, endV) => {
      const cols = (endV - startV) >> 1;
      if (cols < 2) return;
      for (let k = 0; k < cols; k++) {
        const k0 = Math.max(0, k - 1), k1 = Math.min(cols - 1, k + 1);
        const o0 = (startV + k0 * 2) * PILE_FLOATS;
        const o1 = (startV + k1 * 2) * PILE_FLOATS;
        const dx = Math.max(0.5, d[o1] - d[o0]);
        // topY 越小表示雪面越高，斜率与原有 (hr - hl) / (2 * CELL) 同号。
        const slope = (d[o0 + 1] - d[o1 + 1]) / dx;
        const ok = (startV + k * 2) * PILE_FLOATS;
        d[ok + 5] = slope;
        d[ok + PILE_FLOATS + 5] = slope;
      }
    };
    for (const r of roofs) {
      if (!(r.peak > 0.05)) continue;
      const h = r.h, n = r.n, lumps = r.lumps, drop = r.drop, drips = r.drips;
      const z = r.depth;
      const isWin = r.kind === 'window';
      const endFade = r.radius + 7;
      const W = this.W;
      // skip columns that are off-screen (windows straddling a display edge)
      const i0 = Math.max(0, Math.floor((-r.x - 4) / CELL)), i1 = Math.min(n - 1, Math.ceil((W - r.x + 4) / CELL));
      if (i1 <= i0) continue;

      if (r.dock && r.rim && r.spans.length === 3) {
        const rim = r.rim;
        const [leftSpan, topSpan, rightSpan] = r.spans;
        const y0 = r.y + r.dock.drop;
        const rad = rim.radius;
        const smooth = (a, b, x) => {
          const u = Math.max(0, Math.min(1, (x - a) / (b - a)));
          return u * u * (3 - 2 * u);
        };
        const leftH = topSpan.first <= topSpan.last ? crustHeight(h[topSpan.first], lumps[topSpan.first]) : 0;
        const rightH = topSpan.first <= topSpan.last ? crustHeight(h[topSpan.last], lumps[topSpan.last]) : 0;
        const hasLeft = leftSpan.last >= leftSpan.first && leftSpan.end - leftSpan.start >= 2;
        const hasRight = rightSpan.last >= rightSpan.first && rightSpan.end - rightSpan.start >= 2;
        const leftWingH = hasLeft ? crustHeight(h[leftSpan.last], lumps[leftSpan.last]) : 0;
        const rightWingH = hasRight ? crustHeight(h[rightSpan.first], lumps[rightSpan.first]) : 0;
        const leftWingY = r.y - leftWingH;
        const rightWingY = r.y - rightWingH;
        const leftDockY = y0 - leftH;
        const rightDockY = y0 - rightH;

        // 两翼积雪涨高触及 Dock 圆角外切点时，与 Dock 顶雪并入同一连续 TRIANGLE_STRIP（同图层、统一底边着色、零叠层）。
        const mergedL = hasLeft && leftH > 1 && leftWingY <= y0 + rad + 2;
        const mergedR = hasRight && rightH > 1 && rightWingY <= y0 + rad + 2;
        const mergeTL = mergedL ? smooth(y0 + rad + 2, y0 - 10, leftWingY) : 0;
        const mergeTR = mergedR ? smooth(y0 + rad + 2, y0 - 10, rightWingY) : 0;
        // 在即将融合前平滑把底边基准下移至 r.y（Dock 实体内部随后由 DOCK_FS 精确圆角擦除），消除切换帧的明暗跳变。
        const botBlendL = hasLeft && leftH > 1 ? smooth(y0 + rad + 20, y0 + rad + 2, leftWingY) : 0;
        const botBlendR = hasRight && rightH > 1 ? smooth(y0 + rad + 20, y0 + rad + 2, rightWingY) : 0;
        const seamW = Math.min(rad * 0.7, 13);
        const wWing = Math.min(rad, 18);
        const dockW = Math.max(1, topSpan.end - topSpan.start);

        const leftEdgeP = rim.profile(rim.sides[0], 0, leftH);
        const leftSupportY = Math.min(y0, leftEdgeP ? leftEdgeP.topY : y0);
        const rightEdgeP = rim.profile(rim.sides[1], 0, rightH);
        const rightSupportY = Math.min(y0, rightEdgeP ? rightEdgeP.topY : y0);

        const emitWingCol = (i, span, isLeft, merged, mergeT, dockY, supportY) => {
          let lx = r.colX(i);
          if (i === span.first) lx = span.start;
          else if (i === span.last) lx = span.end;
          const x = r.x + (i === n - 1 ? r.w : lx);
          const height = crustHeight(h[i], lumps[i]);
          let topY = r.y - height;
          const dEdge = isLeft ? span.end - lx : lx - span.start;
          if (merged) {
            if (dEdge < seamW) {
              const fused = topY + (dockY - topY) * smooth(-seamW, seamW, -dEdge);
              topY = topY * (1 - mergeT) + fused * mergeT;
            }
          } else if (dEdge < wWing && topY < supportY) {
            // 未融合但两翼高于空 Dock（例如 Dock 刚被清雪）时，对高出的自由雪壁做圆肩收边。
            const t = Math.max(0, Math.min(1, dEdge / wWing));
            const shoulder = Math.sqrt(Math.max(0, 1 - (1 - t) * (1 - t)));
            topY = supportY - (supportY - topY) * shoulder;
          }
          emit(x, topY, r.y, 0, 0, lx, z);
        };

        const emitDockCols = (skipFirst, skipLast) => {
          const t0 = Math.max(topSpan.first, i0), t1 = Math.min(topSpan.last, i1);
          if (t1 < t0) return;
          const ovL = !mergedL && t0 === topSpan.first ? rim.effectiveOverhang(rim.sides[0], leftH) : 0;
          const ovR = !mergedR && t1 === topSpan.last ? rim.effectiveOverhang(rim.sides[1], rightH) : 0;
          const CORNICE_STEPS = 5;
          if (ovL > 0.25) {
            for (let k = 0; k < CORNICE_STEPS; k++) {
              const u = 1 - Math.cos((k / CORNICE_STEPS) * (Math.PI / 2));
              const out = ovL * (1 - u);
              const lx = topSpan.start - out;
              const p = rim.profile(rim.sides[0], -out, leftH);
              if (p) emit(r.x + lx, p.topY, p.botY, 0, 0, lx, z);
            }
          }
          const a = skipFirst ? Math.max(t0, topSpan.first + 1) : t0;
          const b = skipLast ? Math.min(t1, topSpan.last - 1) : t1;
          for (let i = a; i <= b; i++) {
            let lx = r.colX(i);
            if (i === topSpan.first) lx = topSpan.start;
            else if (i === topSpan.last) lx = topSpan.end;
            const height = crustHeight(h[i], lumps[i]);
            const dL = lx - topSpan.start, dR = topSpan.end - lx;
            const frac = (lx - topSpan.start) / dockW;
            const botBlend = botBlendL * (1 - frac) + botBlendR * frac;
            let topY = y0 - height;
            let botY = y0;
            if (dL < rad || dR < rad) {
              const onLeft = dL <= dR;
              const dist = Math.max(0, onLeft ? dL : dR);
              const side = rim.sides[onLeft ? 0 : 1];
              const p = rim.profile(side, dist, height);
              botY = p ? p.botY : rim.base(lx);
              topY = p ? p.topY : botY;
              const merged = onLeft ? mergedL : mergedR;
              if (merged) {
                const mergeT = onLeft ? mergeTL : mergeTR;
                const wingY = onLeft ? leftWingY : rightWingY;
                const fused = dist < seamW
                  ? wingY + (y0 - height - wingY) * smooth(-seamW, seamW, dist)
                  : y0 - height;
                topY = topY * (1 - mergeT) + fused * mergeT;
              }
            }
            if (botBlend > 0) botY += (r.y - botY) * botBlend;
            emit(r.x + lx, topY, botY, 0, 0, lx, z);
          }
          if (ovR > 0.25) {
            for (let k = 1; k <= CORNICE_STEPS; k++) {
              const u = Math.sin((k / CORNICE_STEPS) * (Math.PI / 2));
              const out = ovR * u;
              const lx = topSpan.end + out;
              const p = rim.profile(rim.sides[1], -out, rightH);
              if (p) emit(r.x + lx, p.topY, p.botY, 0, 0, lx, z);
            }
          }
        };

        const l0 = Math.max(leftSpan.first, i0), l1 = Math.min(leftSpan.last, i1);
        const r0 = Math.max(rightSpan.first, i0), r1 = Math.min(rightSpan.last, i1);
        const canMergeL = mergedL && l1 >= l0 && l1 === leftSpan.last && i0 <= topSpan.first;
        const canMergeR = mergedR && r1 >= r0 && r0 === rightSpan.first && i1 >= topSpan.last;

        if (canMergeL && canMergeR) {
          // 两侧均已接触融合：左翼 + Dock 顶 + 右翼合成单一连续三角带，彻底同图层、零接缝。
          const start = v;
          for (let i = l0; i <= l1; i++) emitWingCol(i, leftSpan, true, true, mergeTL, leftDockY, leftSupportY);
          emitDockCols(true, true);
          for (let i = r0; i <= r1; i++) emitWingCol(i, rightSpan, false, true, mergeTR, rightDockY, rightSupportY);
          fillSlopes(start, v);
          this.pileRanges.push(start, v - start);
        } else if (canMergeL) {
          if (r1 >= r0) {
            const start = v;
            for (let i = r0; i <= r1; i++) emitWingCol(i, rightSpan, false, false, 0, rightDockY, rightSupportY);
            fillSlopes(start, v);
            this.pileRanges.push(start, v - start);
          }
          const start = v;
          for (let i = l0; i <= l1; i++) emitWingCol(i, leftSpan, true, true, mergeTL, leftDockY, leftSupportY);
          emitDockCols(true, false);
          fillSlopes(start, v);
          this.pileRanges.push(start, v - start);
        } else if (canMergeR) {
          if (l1 >= l0) {
            const start = v;
            for (let i = l0; i <= l1; i++) emitWingCol(i, leftSpan, true, false, 0, leftDockY, leftSupportY);
            fillSlopes(start, v);
            this.pileRanges.push(start, v - start);
          }
          const start = v;
          emitDockCols(false, true);
          for (let i = r0; i <= r1; i++) emitWingCol(i, rightSpan, false, true, mergeTR, rightDockY, rightSupportY);
          fillSlopes(start, v);
          this.pileRanges.push(start, v - start);
        } else {
          // 两侧均未接触两翼（普通雪 / 暴风雪早期）：三段空间分离不重叠，两端保留完整雪檐。
          if (l1 >= l0) {
            const start = v;
            for (let i = l0; i <= l1; i++) emitWingCol(i, leftSpan, true, false, 0, leftDockY, leftSupportY);
            fillSlopes(start, v);
            this.pileRanges.push(start, v - start);
          }
          if (r1 >= r0) {
            const start = v;
            for (let i = r0; i <= r1; i++) emitWingCol(i, rightSpan, false, false, 0, rightDockY, rightSupportY);
            fillSlopes(start, v);
            this.pileRanges.push(start, v - start);
          }
          const start = v;
          emitDockCols(false, false);
          if (v > start) {
            fillSlopes(start, v);
            this.pileRanges.push(start, v - start);
          }
        }
        continue;
      }

      let start = v;
      for (let i = i0; i <= i1; i++) {
        const lx = r.colX(i);
        const x = r.x + (!isWin && i === n - 1 ? r.w : lx);
        const base = r.y + drop[i];
        const raw = h[i];
        const hv = crustHeight(raw, lumps[i]);
        const hl = i > 0 ? h[i - 1] - drop[i - 1] : raw - drop[i];
        const hr = i < n - 1 ? h[i + 1] - drop[i + 1] : raw - drop[i];
        const slope = (hr - hl) / (2 * CELL);
        // snow drapes over the front edge of the ledge in rounded lobes
        let ov = 0;
        if (isWin && raw > 0.3) {
          const fade = Math.min(1, lx / endFade, (r.w - lx) / endFade);
          ov = Math.min(raw * 0.4, 6.5) * drips[i] * Math.max(0, fade);
        }
        emit(x, base - hv, base, ov, slope, lx, z);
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
  render({ windows, roofs, ground, plows, P, frost, time, clip, play, companions }) {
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
    if (ground.rim) for (const { chunks, dir } of ground.rim.sides) {
      for (let k = 0; k < chunks.length; k++) {
        const s = chunks[k];
        const size = s.radius * 2.55;
        this.batches.front.push(ground.x + s.x, s.y, size, size, dir * (s.age * (8 + k * 2) + k), 0, this.texRegs[5 + (k & 1)], 1, 1, 1, 1);
      }
    }
    if (play) winterSprites(this.batches.ledge, this.reg, play, companions, time);
    for (const p of plows) p.draw(this.batches.ledge, this.batches.add, this.reg);

    gl.useProgram(this.sprite.p);
    gl.uniform2f(this.sprite.u.u_res, W, H);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    if (play) for (const dodo of companions) {
      if (!dodo.visible || dodo.character === 'bird') continue;
      if (!this.inkPainters.has(dodo)) this.inkPainters.set(dodo, inkTilePainter(dodo.dark));
      const bounds = this.inkPainters.get(dodo)(gl, dodo.inkPose());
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
