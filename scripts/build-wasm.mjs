import fs from "fs";
import path from "path";
import zlib from "zlib";
import { execFileSync } from "child_process";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const RUST_MANIFEST = path.join(ROOT, "rust-core", "Cargo.toml");
const WASM_OUT_SRC = path.join(ROOT, "rust-core", "target", "wasm32-unknown-unknown", "release", "swarm_core.wasm");
const WASM_DIR = path.join(ROOT, "swarm-rebuild", "wasm");
const WASM_DEST = path.join(WASM_DIR, "swarm_core.wasm");
const ASSETS_DIR = path.join(ROOT, "swarm-rebuild", "assets");
const BRIDGE_DEST = path.join(ROOT, "swarm-rebuild", "wasm-bridge.js");

execFileSync(
  "cargo",
  ["build", "--manifest-path", RUST_MANIFEST, "--target", "wasm32-unknown-unknown", "--release"],
  { cwd: ROOT, stdio: "inherit" }
);

const wasmBytes = fs.readFileSync(WASM_OUT_SRC);
fs.mkdirSync(WASM_DIR, { recursive: true });
fs.mkdirSync(ASSETS_DIR, { recursive: true });
fs.writeFileSync(WASM_DEST, wasmBytes);

// ---------------------------------------------------------------------------
// 零依赖无损 RGBA PNG 编码器：直接把 Rust 生成的 SDF 位移贴图烘焙进 swarm-rebuild/assets/
// 供 Chrome 扩展以 chrome.runtime.getURL("assets/disp-*.png") 加载，100% 免疫严格 img-src CSP
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", Buffer.alloc(0))]);
}

const { instance } = await WebAssembly.instantiate(wasmBytes, {});
const ex = instance.exports;
const dispPtr = ex.get_disp_buf_ptr();

const DISP_SPECS = [
  { file: "disp-pill.png", w: 320, h: 72, r: 36, rh: 28, depth: 0.34, mag: 0.22 },
  { file: "disp-box-sq.png", w: 224, h: 224, r: 38, rh: 30, depth: 0.3, mag: 0.18 },
  { file: "disp-box-wide.png", w: 320, h: 192, r: 28, rh: 26, depth: 0.26, mag: 0.16 },
  { file: "disp-box-tall.png", w: 192, h: 320, r: 28, rh: 26, depth: 0.26, mag: 0.16 },
];

const generatedAssets = [];
for (const sp of DISP_SPECS) {
  const bytesLen = ex.generate_displacement_rgba(sp.w, sp.h, sp.r, sp.rh, sp.depth, sp.mag);
  const view = new Uint8Array(ex.memory.buffer, dispPtr, bytesLen);
  const pngBuf = encodeRgbaPng(sp.w, sp.h, view);
  const outPath = path.join(ASSETS_DIR, sp.file);
  fs.writeFileSync(outPath, pngBuf);
  generatedAssets.push({ file: sp.file, bytes: pngBuf.length });
}

const b64 = wasmBytes.toString("base64");

const bridgeSource = `/*
 * 自动生成的 Rust/WebAssembly 极速计算桥接层（由 scripts/build-wasm.mjs 生成，请勿手改）
 * - 支持 512 并发游标 O(N) 空间哈希物理、Rust 视口裁切矩阵打包、涟漪步进、Top-K 选区筛选与 SDF 位移计算
 * - 使用异步 WebAssembly.instantiate 绕开 Chromium 主线程 4KB 同步编译限制，并提供完整 TypedArray 兜底
 */
(() => {
  "use strict";

  const WASM_BASE64 = "${b64}";
  const BOID_STRIDE = 12;
  const CURSOR_IN_STRIDE = 6;
  const RENDER_OUT_STRIDE = 6;
  const MAX_CURSORS = 512;
  const BOX_IN_STRIDE = 3;
  const MAX_BOXES = 512;
  const MAX_RIPPLES = 64;

  const SHAPE_TO_ID = Object.freeze({
    arrow: 0,
    dup: 1,
    pen: 2,
    "pen-add": 3,
    "pen-close": 4,
    cross: 5,
    ibeam: 6,
    ew: 7,
    ns: 8,
  });

  const ID_TO_SHAPE = ["arrow", "dup", "pen", "pen-add", "pen-close", "cross", "ibeam", "ew", "ns"];

  function clamp(v, a, b) {
    return v < a ? a : v > b ? b : v;
  }

  function decodeBase64(str) {
    const bin = atob(str);
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  function fallbackGenerateDisp(width, height, radius, refractionHeight, depthEffect, edgeMagnify = 0) {
    const out = new Uint8ClampedArray(width * height * 4);
    const hx = width * 0.5;
    const hy = height * 0.5;
    const r = Math.min(radius, hx, hy);
    const gradR = Math.min(r * 1.45, Math.min(hx, hy));
    let idx = 0;
    for (let py = 0; py < height; py++) {
      const cy = py + 0.5 - hy;
      for (let px = 0; px < width; px++) {
        const cx = px + 0.5 - hx;
        const rx = Math.abs(cx) - (hx - r);
        const ry = Math.abs(cy) - (hy - r);
        const ox = rx > 0 ? rx : 0;
        const oy = ry > 0 ? ry : 0;
        const sd = Math.hypot(ox, oy) - r + Math.min(Math.max(rx, ry), 0);
        if (sd >= 0) {
          out[idx] = 128;
          out[idx + 1] = 128;
          out[idx + 2] = 128;
          out[idx + 3] = 255;
          idx += 4;
          continue;
        }
        const innerDist = -sd;
        let vx = 0;
        let vy = 0;
        if (innerDist < refractionHeight) {
          const t = 1 - innerDist / refractionHeight;
          const t0 = clamp(innerDist / 1.5, 0, 1);
          const t1 = clamp((refractionHeight - innerDist) / 3.0, 0, 1);
          const outerF = t0 * t0 * (3 - 2 * t0);
          const innerF = t1 * t1 * (3 - 2 * t1);
          const c = clamp(t, 0, 0.975);
          const mag = (1 - Math.sqrt(Math.max(0, 1 - c * c))) * outerF * innerF;
          const gcx = Math.abs(cx) - (hx - gradR);
          const gcy = Math.abs(cy) - (hy - gradR);
          const sx = cx >= 0 ? 1 : -1;
          const sy = cy >= 0 ? 1 : -1;
          let gx, gy;
          if (gcx >= 0 || gcy >= 0) {
            const gox = gcx > 0 ? gcx : 0;
            const goy = gcy > 0 ? gcy : 0;
            const gl = Math.hypot(gox, goy) || 1;
            gx = sx * (gox / gl);
            gy = sy * (goy / gl);
          } else {
            const k = gcy <= gcx ? 1 : 0;
            gx = sx * k;
            gy = sy * (1 - k);
          }
          const cLen = Math.hypot(cx, cy) || 1;
          let dx = gx + depthEffect * (cx / cLen);
          let dy = gy + depthEffect * (cy / cLen);
          const dLen = Math.hypot(dx, dy) || 1;
          dx /= dLen;
          dy /= dLen;
          vx = -mag * dx;
          vy = -mag * dy;
          if (edgeMagnify > 0) {
            const edgeT = clamp(innerDist / refractionHeight, 0, 1);
            const pull = edgeMagnify * (1 - edgeT * edgeT * (3 - 2 * edgeT)) * outerF;
            vx += -(cx / hx) * pull;
            vy += -(cy / hy) * pull;
          }
        }
        out[idx] = clamp(Math.round(128 + vx * 127), 0, 255);
        out[idx + 1] = clamp(Math.round(128 + vy * 127), 0, 255);
        out[idx + 2] = 128;
        out[idx + 3] = 255;
        idx += 4;
      }
    }
    return out;
  }

  // O(N) 空间哈希 TypedArray 兜底，保证无 WASM 环境下 500 游标同样流畅
  const fbWant = new Float32Array(MAX_CURSORS * 2);
  const fbHead = new Int32Array(4096);
  const fbNext = new Int32Array(MAX_CURSORS);
  const fbRenderOut = new Float32Array(MAX_CURSORS * RENDER_OUT_STRIDE);
  const fbRippleState = new Float32Array(MAX_RIPPLES * 3).fill(-1);
  const fbRippleOut = new Float32Array(MAX_RIPPLES * 4);
  let fbRippleWrite = 0;
  const fbBoxOut = new Int32Array(16);

  function fallbackStepBoids(list, dt, ox, oy, time, scale, m, tv) {
    const n = Math.min(list.length, MAX_CURSORS);
    if (!n || dt <= 0) return false;
    fbHead.fill(-1);
    const R = 135 * scale * (1 + 0.18 * Math.sin(time * 0.55));
    const swirl = Math.tanh(Math.cos(time * 0.11) * 3);
    for (let i = 0; i < n; i++) {
      const c = list[i];
      const gx = Math.floor(c.x / 96);
      const gy = Math.floor(c.y / 96);
      const b = (gx & 63) + ((gy & 63) << 6);
      fbNext[i] = fbHead[b];
      fbHead[b] = i;

      const vx = c.x - ox;
      const vy = c.y - oy;
      const d = Math.hypot(vx, vy) || 0.01;
      const nx = vx / d;
      const ny = vy / d;
      const ang = Math.atan2(vy, vx);
      const off = (c.orbit - 120) * 0.55 * scale;
      const rr = R * (1 + 0.3 * Math.sin(3 * ang + time * 0.7)) + off;
      const tang = 300 * (0.7 + c.spin * 0.2) * swirl;
      const rad = clamp((rr - d) * 4, -2600, 1400);
      const far = clamp((d - rr) / 600, 0, 1);
      fbWant[i * 2] = -ny * tang + nx * rad - ny * c.curl * 400 * far;
      fbWant[i * 2 + 1] = nx * tang + ny * rad + nx * c.curl * 400 * far;
    }
    for (let i = 0; i < n; i++) {
      const c = list[i];
      let ax = 0;
      let ay = 0;
      let wsum = 0;
      const gx0 = Math.floor(c.x / 96);
      const gy0 = Math.floor(c.y / 96);
      for (let dyc = -1; dyc <= 1; dyc++) {
        const row = ((gy0 + dyc) & 63) << 6;
        for (let dxc = -1; dxc <= 1; dxc++) {
          let cur = fbHead[((gx0 + dxc) & 63) + row];
          let g = 0;
          while (cur >= 0 && g < 48) {
            const j = cur;
            cur = fbNext[j];
            g++;
            if (j === i) continue;
            const q = list[j];
            const dx = q.x - c.x;
            const dy = q.y - c.y;
            const d2 = dx * dx + dy * dy;
            if (d2 >= 8100) continue;
            const w = 1 - Math.sqrt(d2) / 90;
            ax += q.vx * w;
            ay += q.vy * w;
            wsum += w;
          }
        }
      }
      let fx = fbWant[i * 2];
      let fy = fbWant[i * 2 + 1];
      if (wsum > 0) {
        fx = fx * 0.7 + (ax / wsum) * 0.3;
        fy = fy * 0.7 + (ay / wsum) * 0.3;
      }
      const dist = Math.max(0, Math.hypot(c.x - ox, c.y - oy) - 180 * scale);
      const maxV = c.speed * (1.3 + Math.min(3.2, dist / 90));
      const L = Math.hypot(fx, fy);
      if (L > maxV) {
        fx *= maxV / L;
        fy *= maxV / L;
      }
      let gx = (fx - c.vx) * 6;
      let gy = (fy - c.vy) * 6;
      const maxF = c.force * (1.4 + Math.min(5, dist / 50));
      const G = Math.hypot(gx, gy);
      if (G > maxF) {
        gx *= maxF / G;
        gy *= maxF / G;
      }
      c.vx += gx * dt;
      c.vy += gy * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
    }
    let touched = false;
    if (m) {
      const R0 = 48;
      for (let i = 0; i < n; i++) {
        const c = list[i];
        const vx = c.x - m.x;
        const vy = c.y - m.y;
        const d2 = vx * vx + vy * vy;
        if (d2 >= 2304) continue;
        touched = true;
        const d = d2 > 1e-4 ? Math.sqrt(d2) : 0.01;
        const nx = vx / d;
        const ny = vy / d;
        c.x = m.x + nx * R0;
        c.y = m.y + ny * R0;
        const rel = (c.vx - tv.x) * nx + (c.vy - tv.y) * ny;
        if (rel < 0) {
          c.vx -= nx * rel * 1.6;
          c.vy -= ny * rel * 1.6;
        }
        c.vx += nx * 260;
        c.vy += ny * 260;
      }
    }
    for (let i = 0; i < n; i++) {
      const c = list[i];
      if (c.vx * c.vx + c.vy * c.vy < 900) continue;
      const d = ((((Math.atan2(c.vy, c.vx) * 180) / Math.PI + 128 - c.angle + 540) % 360) + 360) % 360 - 180;
      c.angle += d * Math.min(1, dt * 8);
      c.press = Math.max(0, c.press - dt * 6);
    }
    return touched;
  }

  let wasmExports = null;
  let dispPtr = 0;
  let boidsPtr = 0;
  let cursorInPtr = 0;
  let renderOutPtr = 0;
  let ripplesOutPtr = 0;
  let boxInPtr = 0;
  let boxOutPtr = 0;

  const api = {
    isWasm: false,
    backend: "typed-array-fallback",
    wasmSize: ${wasmBytes.length},
    MAX_CURSORS,
    ID_TO_SHAPE,
    ready: null,

    generateDisplacementRGBA(width, height, radius, refractionHeight, depthEffect, edgeMagnify = 0) {
      if (wasmExports) {
        const len = wasmExports.generate_displacement_rgba(width, height, radius, refractionHeight, depthEffect, edgeMagnify);
        if (len > 0) {
          return new Uint8ClampedArray(wasmExports.memory.buffer, dispPtr, len).slice();
        }
      }
      return fallbackGenerateDisp(width, height, radius, refractionHeight, depthEffect, edgeMagnify);
    },

    stepBoids(list, dt, ox, oy, time, scale, m, tv) {
      const n = Math.min(list.length, MAX_CURSORS);
      if (!n) return false;
      if (wasmExports) {
        const view = new Float32Array(wasmExports.memory.buffer, boidsPtr, n * BOID_STRIDE);
        for (let i = 0; i < n; i++) {
          const c = list[i];
          const b = i * BOID_STRIDE;
          view[b] = c.x;
          view[b + 1] = c.y;
          view[b + 2] = c.vx;
          view[b + 3] = c.vy;
          view[b + 4] = c.angle;
          view[b + 5] = c.press;
          view[b + 6] = c.speed;
          view[b + 7] = c.force;
          view[b + 8] = c.spin;
          view[b + 9] = c.curl;
          view[b + 10] = c.orbit;
          view[b + 11] = 0;
        }
        const touched = wasmExports.step_boids_flock(
          n,
          dt,
          ox,
          oy,
          time,
          scale,
          m ? 1 : 0,
          m ? m.x : 0,
          m ? m.y : 0,
          tv ? tv.x : 0,
          tv ? tv.y : 0
        );
        for (let i = 0; i < n; i++) {
          const c = list[i];
          const b = i * BOID_STRIDE;
          c.x = view[b];
          c.y = view[b + 1];
          c.vx = view[b + 2];
          c.vy = view[b + 3];
          c.angle = view[b + 4];
          c.press = view[b + 5];
        }
        return touched !== 0;
      }
      return fallbackStepBoids(list, dt, ox, oy, time, scale, m, tv);
    },

    packRenderCursors(cursors, vp, W, H, dpr) {
      const n = Math.min(cursors.length, MAX_CURSORS);
      if (!n) return { count: 0, data: fbRenderOut };
      if (wasmExports) {
        const inp = new Float32Array(wasmExports.memory.buffer, cursorInPtr, n * CURSOR_IN_STRIDE);
        for (let i = 0; i < n; i++) {
          const c = cursors[i];
          const bi = i * CURSOR_IN_STRIDE;
          inp[bi] = c.x;
          inp[bi + 1] = c.y;
          inp[bi + 2] = c.angle;
          inp[bi + 3] = c.press;
          inp[bi + 4] = c.sticky ? 1 : 0;
          inp[bi + 5] = SHAPE_TO_ID[c.shape] || 0;
        }
        const vis = wasmExports.pack_render_cursors(n, vp.sx, vp.sy, vp.ox, vp.oy, W, H, dpr);
        return {
          count: vis,
          data: new Float32Array(wasmExports.memory.buffer, renderOutPtr, vis * RENDER_OUT_STRIDE),
        };
      }
      const degToRad = Math.PI / 180;
      let vis = 0;
      for (let i = 0; i < n; i++) {
        const c = cursors[i];
        const sx = c.sticky ? c.x : c.x - vp.sx + vp.ox;
        const sy = c.sticky ? c.y : c.y - vp.sy + vp.oy;
        if (sx < -64 || sy < -64 || sx > W + 64 || sy > H + 64) continue;
        const s = (1 - c.press * 0.1) * dpr;
        const rad = c.angle * degToRad;
        const oi = vis * RENDER_OUT_STRIDE;
        fbRenderOut[oi] = sx * dpr;
        fbRenderOut[oi + 1] = sy * dpr;
        fbRenderOut[oi + 2] = rad ? Math.cos(rad) * s : s;
        fbRenderOut[oi + 3] = rad ? Math.sin(rad) * s : 0;
        fbRenderOut[oi + 4] = SHAPE_TO_ID[c.shape] || 0;
        fbRenderOut[oi + 5] = c.press > 0.35 ? 1 : 0;
        vis++;
      }
      return { count: vis, data: fbRenderOut };
    },

    clearRipples() {
      if (wasmExports) wasmExports.clear_ripples();
      for (let i = 0; i < MAX_RIPPLES; i++) fbRippleState[i * 3 + 2] = -1;
    },

    pushRipple(x, y) {
      if (wasmExports) {
        wasmExports.push_ripple(x, y);
        return;
      }
      const idx = fbRippleWrite % MAX_RIPPLES;
      fbRippleWrite++;
      fbRippleState[idx * 3] = x;
      fbRippleState[idx * 3 + 1] = y;
      fbRippleState[idx * 3 + 2] = 0;
    },

    stepRipples(dt) {
      if (wasmExports) {
        const count = wasmExports.step_ripples(dt);
        return {
          count,
          data: new Float32Array(wasmExports.memory.buffer, ripplesOutPtr, count * 4),
        };
      }
      let active = 0;
      for (let i = 0; i < MAX_RIPPLES; i++) {
        const b = i * 3;
        let t = fbRippleState[b + 2];
        if (t < 0) continue;
        t += dt;
        if (t >= 0.56) {
          fbRippleState[b + 2] = -1;
          continue;
        }
        fbRippleState[b + 2] = t;
        const p = t / 0.56;
        const inv = 1 - p;
        const ease = 1 - inv * inv * inv;
        const radius = 27 * (0.16 + 1.06 * ease);
        const alpha = p < 0.55 ? 0.92 - (0.5 * p) / 0.55 : 0.42 * (1 - (p - 0.55) / 0.45);
        const oi = active * 4;
        fbRippleOut[oi] = fbRippleState[b];
        fbRippleOut[oi + 1] = fbRippleState[b + 1];
        fbRippleOut[oi + 2] = radius;
        fbRippleOut[oi + 3] = alpha;
        active++;
      }
      return { count: active, data: fbRippleOut };
    },

    rankBoxes(boxes, maxK) {
      const n = Math.min(boxes.length, MAX_BOXES);
      const k = Math.min(maxK, 16);
      if (!n || !k) return fbBoxOut.subarray(0, 0);
      if (wasmExports) {
        const inp = new Float32Array(wasmExports.memory.buffer, boxInPtr, n * BOX_IN_STRIDE);
        for (let i = 0; i < n; i++) {
          const bx = boxes[i];
          const p = i * BOX_IN_STRIDE;
          inp[p] = bx.w;
          inp[p + 1] = bx.h;
          inp[p + 2] = bx.area;
        }
        const count = wasmExports.rank_visible_boxes(n, k);
        const out = new Uint32Array(wasmExports.memory.buffer, boxOutPtr, count);
        for (let i = 0; i < count; i++) fbBoxOut[i] = out[i];
        return fbBoxOut.subarray(0, count);
      }
      let found = 0;
      const topA = new Float32Array(16).fill(-1);
      for (let i = 0; i < n; i++) {
        const bx = boxes[i];
        if (bx.w < 28 || bx.h < 28) continue;
        let pos = found < k ? found : k;
        for (let j = 0; j < pos; j++) {
          if (bx.area > topA[j]) {
            pos = j;
            break;
          }
        }
        if (pos < k) {
          const end = found < k ? found : k - 1;
          for (let s = end; s > pos; s--) {
            topA[s] = topA[s - 1];
            fbBoxOut[s] = fbBoxOut[s - 1];
          }
          topA[pos] = bx.area;
          fbBoxOut[pos] = i;
          if (found < k) found++;
        }
      }
      return fbBoxOut.subarray(0, found);
    },
  };

  api.ready = (async () => {
    try {
      if (typeof WebAssembly === "undefined" || typeof WebAssembly.instantiate !== "function") return api;
      const bytes = decodeBase64(WASM_BASE64);
      const { instance } = await WebAssembly.instantiate(bytes, {});
      wasmExports = instance.exports;
      dispPtr = wasmExports.get_disp_buf_ptr();
      boidsPtr = wasmExports.get_boids_buf_ptr();
      cursorInPtr = wasmExports.get_cursor_in_ptr();
      renderOutPtr = wasmExports.get_render_out_ptr();
      ripplesOutPtr = wasmExports.get_ripples_out_ptr();
      boxInPtr = wasmExports.get_box_in_ptr();
      boxOutPtr = wasmExports.get_box_out_ptr();
      api.isWasm = true;
      api.backend = "rust-wasm";
    } catch (_) {
      wasmExports = null;
      api.isWasm = false;
      api.backend = "typed-array-fallback";
    }
    return api;
  })();

  window.__swarmWasm = api;
})();
`;

fs.writeFileSync(BRIDGE_DEST, bridgeSource, "utf8");
console.log(JSON.stringify({ ok: true, wasmBytes: wasmBytes.length, assets: generatedAssets, bridgeDest: BRIDGE_DEST }));
