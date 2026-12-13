/*
 * 真机无头 Chrome 500 游标极限性能压测：
 * 测量 Rust/WASM O(N) 空间哈希 Boids + 视口裁切矩阵打包 + 500 并发游标 Canvas2D 满载帧率。
 */
import http from "http";
import fs from "fs";
import path from "path";
import os from "os";
import { spawn } from "child_process";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startStaticServer(port) {
  const mime = {
    ".html": "text/html;charset=utf-8",
    ".js": "application/javascript;charset=utf-8",
    ".json": "application/json",
    ".png": "image/png",
  };
  const srv = http.createServer((req, res) => {
    const u = decodeURIComponent((req.url || "/").split("?")[0]);
    const rel = u === "/" ? "demo/index.html" : u.replace(/^\/+/, "");
    const fp = path.normalize(path.join(ROOT, rel));
    if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
      res.writeHead(404);
      return res.end("Not found");
    }
    res.writeHead(200, { "Content-Type": mime[path.extname(fp)] || "application/octet-stream" });
    fs.createReadStream(fp).pipe(res);
  });
  return new Promise((resolve) => srv.listen(port, "127.0.0.1", () => resolve(srv)));
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 1;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener("open", res);
      this.ws.addEventListener("error", rej);
    });
    this.ws.addEventListener("message", (ev) => {
      const m = JSON.parse(typeof ev.data === "string" ? ev.data : Buffer.from(ev.data).toString("utf8"));
      if (m.id && this.pending.has(m.id)) {
        const { res, rej } = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? rej(new Error(m.error.message)) : res(m.result);
      }
    });
  }
  send(method, params = {}) {
    const id = this.id++;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    try { this.ws.close(); } catch (_) {}
  }
}

(async () => {
  const srv = await startStaticServer(4181);
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), "lg-bench500-"));
  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      "--remote-debugging-port=9231",
      `--user-data-dir=${prof}`,
      "--window-size=1280,800",
      "--no-first-run",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "about:blank",
    ],
    { stdio: "ignore" }
  );

  try {
    let pages = null;
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch("http://127.0.0.1:9231/json/list");
        if (r.ok) { pages = await r.json(); break; }
      } catch (_) {}
      await sleep(200);
    }
    const pageTarget = pages.find((p) => p.type === "page") || pages[0];
    const cdp = new CDP(pageTarget.webSocketDebuggerUrl);
    await cdp.ready;
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Page.navigate", { url: "http://127.0.0.1:4181/demo/index.html" });
    await sleep(900);

    const micro = await cdp.send("Runtime.evaluate", {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        const w = window.__swarmWasm;
        if (w && w.ready) await w.ready;
        const makeList = (cnt) => Array.from({ length: cnt }, (_, i) => ({
          x: 80 + (i % 25) * 45,
          y: 60 + Math.floor(i / 25) * 35,
          vx: 140, vy: -90, angle: 0, press: 0,
          speed: 800, force: 2400, spin: 1.5, curl: 0.4, orbit: 110, shape: "arrow", sticky: false
        }));

        const l120 = makeList(120);
        for (let i = 0; i < 20; i++) w.stepBoids(l120, 0.016, 640, 400, i * 0.016, 1, { x: 640, y: 400 }, { x: 0, y: 0 });
        const b120t = performance.now();
        for (let i = 0; i < 400; i++) w.stepBoids(l120, 0.016, 640, 400, i * 0.016, 1, { x: 640, y: 400 }, { x: 10, y: -5 });
        const boids120Us = ((performance.now() - b120t) * 1000) / 400;

        const l500 = makeList(500);
        for (let i = 0; i < 20; i++) w.stepBoids(l500, 0.016, 640, 400, i * 0.016, 1, { x: 640, y: 400 }, { x: 0, y: 0 });
        const b500t = performance.now();
        for (let i = 0; i < 400; i++) w.stepBoids(l500, 0.016, 640, 400, i * 0.016, 1, { x: 640, y: 400 }, { x: 10, y: -5 });
        const boids500Us = ((performance.now() - b500t) * 1000) / 400;

        const p500t = performance.now();
        const vp = { sx: 0, sy: 0, ox: 0, oy: 0 };
        for (let i = 0; i < 400; i++) w.packRenderCursors(l500, vp, 1280, 800, 1);
        const pack500Us = ((performance.now() - p500t) * 1000) / 400;

        return {
          isWasm: !!(w && w.isWasm),
          backend: w && w.backend,
          wasmSize: w && w.wasmSize,
          boids120Us: Number(boids120Us.toFixed(2)),
          boids500Us: Number(boids500Us.toFixed(2)),
          pack500Us: Number(pack500Us.toFixed(2)),
        };
      })()`,
    });

    // 1b. Active-rebuild FPS benchmark while 24-32 cursors are actively rebuilding demo/index.html
    await cdp.send("Page.navigate", { url: "http://127.0.0.1:4181/demo/index.html" });
    await sleep(600);
    await cdp.send("Runtime.evaluate", {
      expression: `
        document.querySelector('[data-density="dense"]').click();
        document.getElementById("btn-run").click();
      `,
    });
    for (let i = 0; i < 60; i++) {
      await sleep(100);
      const ready = await cdp.send("Runtime.evaluate", {
        returnByValue: true,
        expression: `(() => { const a = window.__swarmRebuild?.app; return !!(a && a.engine && a.engine.started && a.engine.backlog() > 10); })()`,
      });
      if (ready.result?.value) break;
    }
    const activeRebuildStats = await cdp.send("Runtime.evaluate", {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        const a = window.__swarmRebuild && window.__swarmRebuild.app;
        const deltas = [];
        let last = performance.now();
        for (let i = 0; i < 75; i++) {
          await new Promise((r) => requestAnimationFrame(r));
          const now = performance.now();
          deltas.push(now - last);
          last = now;
        }
        const sorted = [...deltas].sort((x, y) => x - y);
        const total = deltas.reduce((s, v) => s + v, 0);
        const root = a && a.view && a.view.root;
        return {
          cursors: a && a.engine ? a.engine.cursors.length : 0,
          doneCount: a && a.engine ? a.engine.doneCount : 0,
          domSelBoxes: root ? root.querySelectorAll(".sel-box").length : -1,
          domBadges: root ? root.querySelectorAll(".badge").length : -1,
          effectiveFps: Number(((deltas.length * 1000) / total).toFixed(1)),
          medianMs: Number(sorted[Math.floor(sorted.length * 0.5)].toFixed(2)),
          p95Ms: Number(sorted[Math.floor(sorted.length * 0.95)].toFixed(2)),
        };
      })()`,
    });
    await cdp.send("Runtime.evaluate", { expression: `window.__swarmRebuild && window.__swarmRebuild.stop(false);` });
    await sleep(300);

    // 2. Full 500-cursor Canvas2D flocking benchmark
    await cdp.send("Page.navigate", { url: "http://127.0.0.1:4181/demo/index.html" });
    await sleep(700);
    await cdp.send("Runtime.evaluate", {
      expression: `
        document.querySelector('[data-density="ultra"]').click();
        document.getElementById("btn-run").click();
      `,
    });
    await sleep(2200);

    const frameStats = await cdp.send("Runtime.evaluate", {
      awaitPromise: true,
      returnByValue: true,
      expression: `(async () => {
        const a = window.__swarmRebuild && window.__swarmRebuild.app;
        if (a && a.engine) {
          a.engine.flocking = true;
          a.engine.mouse = { x: 640, y: 400 };
          a.engine.density = { min: 500, max: 500, flock: 500, intro: 500 };
          while (a.engine.cursors.length < 500) {
            const c = a.engine.makeCursor(60 + (a.engine.cursors.length % 25) * 46, 50 + Math.floor(a.engine.cursors.length / 25) * 35);
            c.follow = true;
            a.engine.cursors.push(c);
          }
        }
        const deltas = [];
        let last = performance.now();
        for (let i = 0; i < 120; i++) {
          await new Promise((r) => requestAnimationFrame(r));
          const now = performance.now();
          deltas.push(now - last);
          last = now;
        }
        const sorted = [...deltas].sort((x, y) => x - y);
        const total = deltas.reduce((s, v) => s + v, 0);
        const cursorDomCount = a && a.view && a.view.root ? a.view.root.querySelectorAll(".cursor").length : 0;
        return {
          cursors: a && a.engine ? a.engine.cursors.length : 0,
          cursorDomCount,
          effectiveFps: Number(((deltas.length * 1000) / total).toFixed(1)),
          medianMs: Number(sorted[Math.floor(sorted.length * 0.5)].toFixed(2)),
          p95Ms: Number(sorted[Math.floor(sorted.length * 0.95)].toFixed(2)),
        };
      })()`,
    });

    console.log(
      "BENCHMARK_500:",
      JSON.stringify(
        {
          micro: micro.result.value,
          activeRebuild: activeRebuildStats.result.value,
          frameStats: frameStats.result.value,
        },
        null,
        2
      )
    );
    cdp.close();
  } finally {
    try { chrome.kill(); } catch (_) {}
    try { srv.closeAllConnections && srv.closeAllConnections(); } catch (_) {}
    srv.close();
    await sleep(300);
    try { fs.rmSync(prof, { recursive: true, force: true }); } catch (_) {}
    process.exit(0);
  }
})();
