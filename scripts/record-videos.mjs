/*
 * 真机 Chrome CDP + FFmpeg 高清录屏与拼图脚本（v4.0）
 * 录制：
 * 1) 本仓库页面实机演示 github-repo-demo.mp4 + github-repo-demo.gif + sheet-github-repo-demo.png
 * 2) 浅色演示页 demo-light.mp4  3) 深色演示页 demo-dark.mp4  4) 真实网站 hyperiux-real-site.mp4
 * 5) 中文选项页 options-preview.png
 */
import http from "http";
import fs from "fs";
import path from "path";
import os from "os";
import { spawn, execFileSync } from "child_process";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const REC_DIR = path.join(ROOT, "recordings");
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const FFMPEG = "D:\\ruanjian\\ffmpeg\\bin\\ffmpeg.exe";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startStaticServer(port) {
  const mime = {
    ".html": "text/html;charset=utf-8",
    ".js": "application/javascript;charset=utf-8",
    ".json": "application/json",
    ".png": "image/png",
    ".css": "text/css",
    ".svg": "image/svg+xml",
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
    this.listeners = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener("open", res);
      this.ws.addEventListener("error", rej);
    });
    this.ws.addEventListener("message", (ev) => {
      let msg;
      try {
        const text = typeof ev.data === "string" ? ev.data : Buffer.from(ev.data).toString("utf8");
        msg = JSON.parse(text);
      } catch (_) {
        return;
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      } else if (msg.method && this.listeners.has(msg.method)) {
        for (const fn of this.listeners.get(msg.method)) fn(msg.params);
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
  on(method, fn) {
    this.listeners.set(method, [fn]);
  }
  close() {
    try { this.ws.close(); } catch (_) {}
  }
}

async function waitForPort(port) {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (r.ok) return await r.json();
    } catch (_) {}
    await sleep(200);
  }
  throw new Error("Chrome CDP port timeout");
}

async function sweepMouse(cdp, points, totalMs) {
  const stepMs = 30;
  const steps = Math.max(1, Math.floor(totalMs / stepMs));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const seg = t * (points.length - 1);
    const ix = Math.min(points.length - 2, Math.floor(seg));
    const local = seg - ix;
    const x = points[ix][0] + (points[ix + 1][0] - points[ix][0]) * local;
    const y = points[ix][1] + (points[ix + 1][1] - points[ix][1]) * local;
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await sleep(stepMs);
  }
}

async function recordScenario(cdp, name, fn, makeGif = false) {
  const tmpFrames = path.join(REC_DIR, `_frames_${name}`);
  fs.rmSync(tmpFrames, { recursive: true, force: true });
  fs.mkdirSync(tmpFrames, { recursive: true });

  const frames = [];
  let recording = true;

  cdp.on("Page.screencastFrame", async ({ data, metadata, sessionId }) => {
    if (recording) {
      const idx = frames.length;
      const fp = path.join(tmpFrames, `f_${String(idx).padStart(4, "0")}.png`);
      fs.writeFileSync(fp, Buffer.from(data, "base64"));
      frames.push({ fp, ts: metadata.timestamp || performance.now() / 1000 });
    }
    try { await cdp.send("Page.screencastFrameAck", { sessionId }); } catch (_) {}
  });

  await cdp.send("Page.startScreencast", { format: "png", maxWidth: 1280, maxHeight: 800, everyNthFrame: 1 });
  const result = await fn();
  recording = false;
  await cdp.send("Page.stopScreencast").catch(() => {});

  if (frames.length < 2) throw new Error(`Too few frames captured for ${name}: ${frames.length}`);
  const lines = [];
  for (let i = 0; i < frames.length; i++) {
    const dur =
      i < frames.length - 1
        ? Math.max(0.02, Math.min(0.5, frames[i + 1].ts - frames[i].ts))
        : 0.25;
    lines.push(`file '${frames[i].fp.replace(/\\/g, "/")}'`);
    lines.push(`duration ${dur.toFixed(4)}`);
  }
  lines.push(`file '${frames[frames.length - 1].fp.replace(/\\/g, "/")}'`);
  const listPath = path.join(tmpFrames, "concat.txt");
  fs.writeFileSync(listPath, lines.join("\n"));

  const outMp4 = path.join(REC_DIR, `${name}.mp4`);
  const outSheet = path.join(REC_DIR, `sheet-${name}.png`);
  execFileSync(
    FFMPEG,
    ["-y", "-f", "concat", "-safe", "0", "-i", listPath, "-vf", "fps=30,scale=1280:800:flags=lanczos", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "19", outMp4],
    { stdio: "pipe" }
  );
  execFileSync(
    FFMPEG,
    ["-y", "-i", outMp4, "-vf", "fps=0.75,scale=640:400,tile=3x2", "-frames:v", "1", outSheet],
    { stdio: "pipe" }
  );

  let outGif = null;
  if (makeGif) {
    outGif = path.join(REC_DIR, `${name}.gif`);
    execFileSync(
      FFMPEG,
      [
        "-y",
        "-i",
        outMp4,
        "-vf",
        "fps=12,scale=800:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128[p];[s1][p]paletteuse=dither=bayer",
        outGif,
      ],
      { stdio: "pipe" }
    );
  }

  fs.rmSync(tmpFrames, { recursive: true, force: true });
  return { name, outMp4, outGif, outSheet, frameCount: frames.length, ...result };
}

(async () => {
  fs.mkdirSync(REC_DIR, { recursive: true });
  const srv = await startStaticServer(4179);
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "lg-chrome4-"));
  const wasmCode = fs.readFileSync(path.join(ROOT, "swarm-rebuild", "wasm-bridge.js"), "utf8");
  const lgCode = fs.readFileSync(path.join(ROOT, "swarm-rebuild", "liquid-glass.js"), "utf8");
  const grooveCode = fs.readFileSync(path.join(ROOT, "swarm-rebuild", "groove-audio.js"), "utf8");
  const swarmCode = fs.readFileSync(path.join(ROOT, "swarm-rebuild", "swarm.js"), "utf8");

  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      "--remote-debugging-port=9229",
      `--user-data-dir=${profileDir}`,
      "--window-size=1280,800",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "about:blank",
    ],
    { stdio: "ignore" }
  );

  const consoleErrors = [];
  try {
    const pages = await waitForPort(9229);
    const pageTarget = pages.find((p) => p.type === "page") || pages[0];
    const cdp = new CDP(pageTarget.webSocketDebuggerUrl);
    await cdp.ready;
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    cdp.on("Runtime.exceptionThrown", (p) => consoleErrors.push(p.exceptionDetails?.text || "exception"));

    // 1. Light demo (default 48->120)
    const rLight = await recordScenario(cdp, "demo-light", async () => {
      await cdp.send("Page.navigate", { url: "http://127.0.0.1:4179/demo/index.html" });
      await sleep(900);
      await cdp.send("Runtime.evaluate", { expression: `document.querySelector('[data-density="dense"]').click(); document.getElementById("btn-run").click();` });
      await sleep(1700);
      await sweepMouse(cdp, [[360, 260], [640, 290], [820, 440], [520, 520], [340, 380]], 3800);
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "m", code: "KeyM" });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "m", code: "KeyM" });
      await sleep(700);
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "k", code: "KeyK" });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "k", code: "KeyK" });
      await sleep(900);
      const stats = await cdp.send("Runtime.evaluate", {
        expression: `(() => { const a = window.__swarmRebuild?.app; return a ? { items: a.model?.items?.length || 0, done: a.engine?.doneCount || 0, musicOn: a.sfx?.musicOn, typingOn: a.sfx?.typingOn } : null; })()`,
        returnByValue: true,
      });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape" });
      await sleep(400);
      return { stats: stats.result?.value };
    });
    console.log("Recorded:", JSON.stringify(rLight));

    // 2. Dark demo
    const rDark = await recordScenario(cdp, "demo-dark", async () => {
      await cdp.send("Page.navigate", { url: "http://127.0.0.1:4179/demo/index.html#dark" });
      await sleep(900);
      await cdp.send("Runtime.evaluate", { expression: `document.querySelector('[data-density="dense"]').click(); document.getElementById("btn-run").click();` });
      await sleep(1700);
      await sweepMouse(cdp, [[350, 280], [660, 320], [840, 470], [490, 500], [640, 360]], 4200);
      const stats = await cdp.send("Runtime.evaluate", {
        expression: `(() => { const a = window.__swarmRebuild?.app; return a ? { items: a.model?.items?.length || 0, done: a.engine?.doneCount || 0, theme: a.view?.theme } : null; })()`,
        returnByValue: true,
      });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape" });
      await sleep(400);
      return { stats: stats.result?.value };
    });
    console.log("Recorded:", JSON.stringify(rDark));

    // 3. Real GitHub Repo page recording (with GIF for README!)
    await cdp.send("Page.navigate", { url: "https://github.com/siweimidu/liquid-glass-swarm-cursors" });
    await sleep(3200);
    const rRepo = await recordScenario(cdp, "github-repo-demo", async () => {
      await sleep(400);
      const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
      await cdp.send("Runtime.evaluate", {
        expression: `window.__swarmShot = "data:image/png;base64,${shot.data}"; window.__swarmHidden = false; window.__swarmGlassConfig = { preset: "clear", theme: "auto", swarmDensity: "dense", refraction: true, dispersion: true, showRulers: true, ripples: true, musicOn: true, typingOn: true };`,
      });
      await cdp.send("Runtime.evaluate", { expression: wasmCode });
      await cdp.send("Runtime.evaluate", { expression: lgCode });
      await cdp.send("Runtime.evaluate", { expression: grooveCode });
      await cdp.send("Runtime.evaluate", { expression: swarmCode });
      await sleep(2000);
      await sweepMouse(cdp, [[320, 260], [680, 340], [920, 480], [540, 560], [640, 380]], 6200);
      const stats = await cdp.send("Runtime.evaluate", {
        expression: `(() => { const a = window.__swarmRebuild?.app; const hr = a?.view ? (a.view.hudRoot || a.view.root) : null; return a ? { items: a.model?.items?.length || 0, tasks: a.model?.tasks?.length || 0, done: a.engine?.doneCount || 0, theme: a.view?.theme, scrollBtn: hr?.querySelector('[data-a="tour"]')?.textContent } : null; })()`,
        returnByValue: true,
      });
      return { stats: stats.result?.value };
    }, true);
    console.log("Recorded:", JSON.stringify(rRepo));

    // 4. Real site: vault.hyperiux.com
    await cdp.send("Page.navigate", { url: "https://vault.hyperiux.com/effects/cursor-effects/liquid-glass-cursor" });
    for (let w = 0; w < 30; w++) {
      await sleep(350);
      const ready = await cdp.send("Runtime.evaluate", {
        expression: `(() => { const h1 = document.querySelector("h1"); const ifr = document.querySelector("iframe"); return !!(h1 && h1.getBoundingClientRect().width > 50 && (!ifr || ifr.getBoundingClientRect().width > 200)); })()`,
        returnByValue: true,
      });
      if (ready.result?.value) break;
    }
    await sleep(1200);
    const rHyper = await recordScenario(cdp, "hyperiux-real-site", async () => {
      await sleep(500);
      const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
      await cdp.send("Runtime.evaluate", {
        expression: `window.__swarmShot = "data:image/png;base64,${shot.data}"; window.__swarmHidden = false;`,
      });
      await cdp.send("Runtime.evaluate", { expression: wasmCode });
      await cdp.send("Runtime.evaluate", { expression: lgCode });
      await cdp.send("Runtime.evaluate", { expression: grooveCode });
      await cdp.send("Runtime.evaluate", { expression: swarmCode });
      await sleep(2200);
      await sweepMouse(cdp, [[420, 240], [720, 340], [740, 560], [500, 620], [580, 380]], 6500);
      const stats = await cdp.send("Runtime.evaluate", {
        expression: `(() => { const a = window.__swarmRebuild?.app; return a ? { items: a.model?.items?.length || 0, tasks: a.model?.tasks?.length || 0, done: a.engine?.doneCount || 0, theme: a.view?.theme, docH: a.model?.docH || 0 } : null; })()`,
        returnByValue: true,
      });
      return { stats: stats.result?.value };
    });
    console.log("Recorded:", JSON.stringify(rHyper));

    // 5. Refresh options-preview.png
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 620, height: 840, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Page.navigate", { url: "http://127.0.0.1:4179/swarm-rebuild/options.html" });
    await sleep(500);
    const optShot = await cdp.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(REC_DIR, "options-preview.png"), Buffer.from(optShot.data, "base64"));

    console.log("Console errors:", JSON.stringify(consoleErrors));
    cdp.close();
  } finally {
    try { chrome.kill(); } catch (_) {}
    srv.close();
    await sleep(350);
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch (_) {}
  }
})();
