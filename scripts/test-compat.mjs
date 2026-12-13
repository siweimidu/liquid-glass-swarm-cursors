/*
 * 全站兼容性 + 扩展 Offscreen 音频 + 零蓝线光学全套验证脚本
 * 1) 验证升级后高曲率+全色散 SVG 滤镜在纯白底上蓝色异常像素为 0
 * 2) 加载真实已解压 Chrome 扩展 (--load-extension) 验证 offscreen.html AudioContext === "running"
 * 3) 在 github.com / dash.cloudflare.com / tailwindcss.com / hyperiux / demo 五大站点上验证 0 img-src CSP 报错与 0 JS 异常
 */
import http from "http";
import fs from "fs";
import path from "path";
import os from "os";
import { spawn, execFileSync } from "child_process";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const EXT_DIR = path.join(ROOT, "swarm-rebuild");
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
    this.listeners = new Map();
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
      } else if (m.method && this.listeners.has(m.method)) {
        for (const fn of this.listeners.get(m.method)) fn(m.params);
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

(async () => {
  // 1) Pure-white SVG blue-line pixel check on upgraded v4.0 filters
  const tmpPx = fs.mkdtempSync(path.join(os.tmpdir(), "lg-px4-"));
  const wasmCode = fs.readFileSync(path.join(EXT_DIR, "wasm-bridge.js"), "utf8");
  const lgCode = fs.readFileSync(path.join(EXT_DIR, "liquid-glass.js"), "utf8");
  const grooveCode = fs.readFileSync(path.join(EXT_DIR, "groove-audio.js"), "utf8");
  const swarmCode = fs.readFileSync(path.join(EXT_DIR, "swarm.js"), "utf8");

  const pxHtml = `<!doctype html><html><body style="margin:0;background:#ffffff;width:800px;height:300px">
<svg id="defs" style="position:absolute;width:0;height:0"></svg>
<div style="position:absolute;left:20px;top:20px;width:280px;height:44px;border-radius:999px;overflow:hidden;clip-path:inset(0 round 999px);backdrop-filter:url(#lg-hud-pill)"></div>
<div style="position:absolute;left:330px;top:20px;width:96px;height:96px;border-radius:14px;overflow:hidden;clip-path:inset(0 round 14px);backdrop-filter:url(#lg-box-square)"></div>
<div style="position:absolute;left:20px;top:120px;width:240px;height:120px;border-radius:14px;overflow:hidden;clip-path:inset(0 round 14px);backdrop-filter:url(#lg-box-wide)"></div>
<div style="position:absolute;left:330px;top:140px;width:90px;height:140px;border-radius:14px;overflow:hidden;clip-path:inset(0 round 14px);backdrop-filter:url(#lg-box-tall)"></div>
<script>${wasmCode}\n${lgCode}\n${grooveCode}
window.__swarmWasm.ready.then(() => {
  document.getElementById("defs").innerHTML = window.__swarmLiquidGlass.createDefsMarkup({preset:"clear",refraction:true,dispersion:true});
});
</script></body></html>`;
  const pxFp = path.join(tmpPx, "px.html");
  const pxPng = path.join(tmpPx, "px.png");
  fs.writeFileSync(pxFp, pxHtml);
  execFileSync(CHROME, ["--headless=new", "--window-size=800,300", "--screenshot=" + pxPng, "file:///" + pxFp.replace(/\\/g, "/")], { stdio: "ignore" });
  const pyOut = execFileSync(
    "python",
    [
      "-c",
      `from PIL import Image; im=Image.open(r"${pxPng}").convert("RGB");
for n,x0,y0,w,h in [("hud_pill",20,20,280,44),("box_sq",330,20,96,96),("box_wide",20,120,240,120),("box_tall",330,140,90,140)]:
    b=sum(1 for y in range(y0,y0+h) for x in range(x0,x0+w) if im.getpixel((x,y))[2]-max(im.getpixel((x,y))[0],im.getpixel((x,y))[1])>15)
    print(n, "blue_px=", b)`,
    ],
    { encoding: "utf8" }
  );
  console.log("PIXEL_CHECK:\n" + pyOut.trim());
  fs.rmSync(tmpPx, { recursive: true, force: true });

  // 2) Extension offscreen audio verification + 5-site real browser compatibility test
  const srv = await startStaticServer(4183);
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), "lg-compat4-"));
  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      "--remote-debugging-port=9235",
      `--user-data-dir=${prof}`,
      `--disable-extensions-except=${EXT_DIR}`,
      `--load-extension=${EXT_DIR}`,
      "--window-size=1280,800",
      "--no-first-run",
      "about:blank",
    ],
    { stdio: "ignore" }
  );

  try {
    let list = null;
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch("http://127.0.0.1:9235/json/list");
        if (r.ok) {
          list = await r.json();
          if (list.some((t) => t.url.startsWith("chrome-extension://"))) break;
        }
      } catch (_) {}
      await sleep(250);
    }
    const extTarget = list.find((t) => t.url.startsWith("chrome-extension://"));
    const extId = extTarget ? new URL(extTarget.url).hostname : null;
    console.log("EXT_ID:", extId || "none");

    // Probe extension service worker ensureOffscreenAudio + offscreen AudioContext state + v5.0.0 soundPack init!
    let offscreenAudioState = "skipped";
    if (extId) {
      const pageForOpt = list.find((t) => t.type === "page") || list[0];
      const cdpExt = new CDP(pageForOpt.webSocketDebuggerUrl);
      await cdpExt.ready;
      await cdpExt.send("Page.enable");
      await cdpExt.send("Runtime.enable");
      await cdpExt.send("Page.navigate", { url: `chrome-extension://${extId}/options.html` });
      await sleep(700);
      const audioCheck = await cdpExt.send("Runtime.evaluate", {
        awaitPromise: true,
        returnByValue: true,
        expression: `(async () => {
          await chrome.runtime.sendMessage({ type: "swarm:ensure-audio" });
          const p = chrome.runtime.connect({ name: "swarm-audio" });
          const st = await new Promise((res) => {
            p.onMessage.addListener((m) => { if (m && m.type === "state") res(m); });
            p.postMessage({ cmd: "init", musicOn: true, typingOn: true, soundPack: "upstream", musicVol: 0.85, typingVol: 0.95 });
            setTimeout(() => res({ timeout: true }), 1500);
          });
          p.postMessage({ cmd: "setSoundPack", pack: "lofi" });
          p.postMessage({ cmd: "setVolumes", musicVol: 0.7, typingVol: 0.8 });
          p.postMessage({ cmd: "close", fade: 0.05 });
          return st;
        })()`,
      });
      offscreenAudioState = audioCheck.result.value;
      console.log("OFFSCREEN_AUDIO_CHECK:", JSON.stringify(offscreenAudioState));
      cdpExt.close();
    }

    // Now test 5 websites with extension asset URLs / runtime checks
    const pageList = await (await fetch("http://127.0.0.1:9235/json/list")).json();
    const pageTarget = pageList.find((t) => t.type === "page") || pageList[0];
    const cdp = new CDP(pageTarget.webSocketDebuggerUrl);
    await cdp.ready;
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Log.enable");

    const errs = [];
    cdp.on("Runtime.exceptionThrown", (p) => errs.push("EXC:" + (p.exceptionDetails?.text || "")));
    cdp.on("Log.entryAdded", (p) => {
      if (p.entry?.level === "error") errs.push("LOG:" + p.entry.text);
    });

    const sites = [
      "http://127.0.0.1:4183/demo/index.html",
      "https://github.com/siweimidu/liquid-glass-swarm-cursors",
      "https://tailwindcss.com/",
      "https://dash.cloudflare.com/",
      "https://vault.hyperiux.com/effects/cursor-effects/liquid-glass-cursor",
      "https://cpp-3d-styles.petergostev.chatgpt.site/",
    ];

    const assetBootstrap = extId
      ? `window.__swarmDispAssets = {
          "disp-pill.png": "chrome-extension://${extId}/assets/disp-pill.png",
          "disp-box-sq.png": "chrome-extension://${extId}/assets/disp-box-sq.png",
          "disp-box-wide.png": "chrome-extension://${extId}/assets/disp-box-wide.png",
          "disp-box-tall.png": "chrome-extension://${extId}/assets/disp-box-tall.png",
        };`
      : "";

    for (const url of sites) {
      errs.length = 0;
      await cdp.send("Page.navigate", { url });
      await sleep(url.includes("127.0.0.1") ? 700 : 3200);
      const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
      await cdp.send("Runtime.evaluate", {
        expression: `window.__swarmShot = "data:image/png;base64,${shot.data}"; window.__swarmHidden = false; ${assetBootstrap}`,
      });
      await cdp.send("Runtime.evaluate", { expression: wasmCode });
      await cdp.send("Runtime.evaluate", { expression: lgCode });
      await cdp.send("Runtime.evaluate", { expression: grooveCode });
      await cdp.send("Runtime.evaluate", { expression: swarmCode });
      for (let w = 0; w < 30; w++) {
        await sleep(160);
        const st = await cdp.send("Runtime.evaluate", {
          returnByValue: true,
          expression: `(() => { const a = window.__swarmRebuild?.app; return !!(a && a.engine && a.engine.started && a.engine.doneCount > 0); })()`,
        });
        if (st.result?.value) break;
      }
      const res = await cdp.send("Runtime.evaluate", {
        returnByValue: true,
        expression: `(() => {
          const w = window.__swarmWasm;
          const a = window.__swarmRebuild && window.__swarmRebuild.app;
          const hr = a && a.view ? (a.view.hudRoot || a.view.root) : null;
          const bTour = hr ? hr.querySelector('[data-a="tour"]')?.textContent : null;
          const bRec = hr ? hr.querySelector('[data-a="rec"]') : null;
          const bRecHud = hr ? hr.querySelector('[data-a="rec-hud"]')?.textContent : null;
          const bMore = hr ? hr.querySelector('[data-a="more"]') : null;
          const bRipples = hr ? hr.querySelector('[data-a="ripples"]') : null;
          const ripplesDefaultOn = !!(bRipples && bRipples.classList.contains("on") && (!window.__swarmGlassConfig || window.__swarmGlassConfig.ripples !== false));
          const domOverlayLeaks = a && a.view && a.view.root ? a.view.root.querySelectorAll(".sel-box, .badge").length : -1;
          const hasDualHost = !!(a && a.view && a.view.host && a.view.hudHost && a.view.host !== a.view.hudHost && a.view.root && !a.view.root.querySelector(".hud"));
          let menuWorks = false;
          if (a && hr && bMore) {
            bMore.click();
            const menuOpen = !a.view.hudMenu.hidden;
            const packBtn = hr.querySelector('[data-a="pack"][data-v="upstream"]');
            const csBtn = hr.querySelector('[data-a="cstyle"][data-v="sky-glass"]');
            const cminEl = hr.querySelector('[data-a="cmin"]');
            const cmaxEl = hr.querySelector('[data-a="cmax"]');
            const siBtn = hr.querySelector('[data-a="skip-intro"]');
            if (packBtn) packBtn.click();
            if (csBtn) csBtn.click();
            if (siBtn) siBtn.click();
            if (cminEl && cmaxEl) {
              cminEl.value = "15"; cminEl.dispatchEvent(new Event("input", { bubbles: true }));
              cmaxEl.value = "35"; cmaxEl.dispatchEvent(new Event("input", { bubbles: true }));
            }
            menuWorks = menuOpen && a.sfx?.soundPack === "upstream" && a.view?.cursorAtlas?.cursorStyle === "sky-glass" && !!window.__swarmGlassConfig?.skipIntro && a.engine?.density?.min === 15 && a.engine?.density?.max === 35;
            if (siBtn) siBtn.click();
            if (cminEl && cmaxEl) {
              cminEl.value = "4"; cminEl.dispatchEvent(new Event("input", { bubbles: true }));
              cmaxEl.value = "32"; cmaxEl.dispatchEvent(new Event("input", { bubbles: true }));
            }
            bMore.click();
          }
          const idleWandering = a && a.engine ? a.engine.cursors.filter((c) => !c.task && !c.leaving && !c.follow && c.idleFor > 0.35).length : -1;
          const capturedMediaCount = a && a.model ? a.model.items.filter((it) => it.kind === "image" && it.sig && it.sig.startsWith("shot:")).length : 0;
          return {
            hasApp: !!a,
            hasDualHost,
            hasRecBtn: !!bRec,
            recHudLabel: bRecHud,
            hasMoreBtn: !!bMore,
            ripplesDefaultOn,
            domOverlayLeaks,
            menuWorks,
            idleWandering,
            capturedMediaCount,
            backend: w && w.backend,
            items: a && a.model ? a.model.items.length : 0,
            tasks: a && a.model ? a.model.tasks.length : 0,
            done: a && a.engine ? a.engine.doneCount : 0,
            started: !!(a && a.engine && a.engine.started),
            theme: a && a.view ? a.view.theme : null,
            scrollBtn: bTour,
            musicOn: a && a.sfx ? a.sfx.musicOn : null,
            typingOn: a && a.sfx ? a.sfx.typingOn : null,
          };
        })()`,
      });
      const cspImgErrs = errs.filter((e) => /img-src|Refused to load the image|Content Security Policy/i.test(e));
      const jsExcs = errs.filter((e) => e.startsWith("EXC:"));
      console.log("SITE_CHECK:", url, JSON.stringify({ ...res.result.value, cspImgErrCount: cspImgErrs.length, jsExcs }));
    }

    // 3) Mobile viewport (390x844 touch) adaptive HUD & density check
    errs.length = 0;
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 390, height: 844, deviceScaleFactor: 2, mobile: true,
    });
    await cdp.send("Page.navigate", { url: "http://127.0.0.1:4183/demo/index.html" });
    await sleep(700);
    await cdp.send("Runtime.evaluate", { expression: wasmCode });
    await cdp.send("Runtime.evaluate", { expression: lgCode });
    await cdp.send("Runtime.evaluate", { expression: grooveCode });
    await cdp.send("Runtime.evaluate", { expression: swarmCode });
    await sleep(2400);
    const mobCheck = await cdp.send("Runtime.evaluate", {
      returnByValue: true,
      expression: `(() => {
        const a = window.__swarmRebuild && window.__swarmRebuild.app;
        const r = a && a.view && a.view.hud ? a.view.hud.getBoundingClientRect() : null;
        return {
          hasApp: !!a,
          vw: window.innerWidth,
          hudW: r ? Math.round(r.width) : -1,
          hudLeft: r ? Math.round(r.left) : -1,
          hudRight: r ? Math.round(r.right) : -1,
          fitsMobile: !!(r && r.left >= 0 && r.right <= window.innerWidth),
          densityMax: a && a.engine ? a.engine.density.max : -1,
        };
      })()`,
    });
    console.log("MOBILE_CHECK:", JSON.stringify({ ...mobCheck.result.value, jsExcs: errs.filter((e) => e.startsWith("EXC:")) }));
    await cdp.send("Emulation.clearDeviceMetricsOverride");

    // 4) Standalone zero-button boot bundle (dist/liquid-glass-boot.js) verification
    errs.length = 0;
    const bootCode = fs.readFileSync(path.join(ROOT, "dist", "liquid-glass-boot.js"), "utf8");
    await cdp.send("Page.navigate", { url: "http://127.0.0.1:4183/demo/index.html" });
    await sleep(600);
    await cdp.send("Runtime.evaluate", {
      expression: `window.__swarmBootMode = true; window.__swarmBootConfig = { autoExitMs: 250, soundOn: false };`,
    });
    await cdp.send("Runtime.evaluate", { expression: bootCode });
    let bootMid = { hasApp: false, hasRebuildHost: false, hudHostCount: 0, bootMode: false };
    for (let i = 0; i < 30; i++) {
      await sleep(250);
      const st = await cdp.send("Runtime.evaluate", {
        returnByValue: true,
        expression: `(() => {
          const a = window.__swarmRebuild && window.__swarmRebuild.app;
          if (a && a.engine && a.engine.started) a.engine.speed = 3;
          return {
            hasApp: !!a,
            started: !!(a && a.engine && a.engine.started),
            hasRebuildHost: !!document.querySelector('[data-swarm-rebuild]'),
            hudHostCount: document.querySelectorAll('[data-swarm-hud]').length,
            bootMode: !!window.__swarmBootMode,
          };
        })()`,
      });
      bootMid = st.result.value;
      if (bootMid.started) break;
    }
    let exitedCleanly = false;
    for (let i = 0; i < 50; i++) {
      await sleep(250);
      const st = await cdp.send("Runtime.evaluate", {
        returnByValue: true,
        expression: `({ hasApp: !!(window.__swarmRebuild && window.__swarmRebuild.app), hosts: document.querySelectorAll('[data-swarm-rebuild], [data-swarm-hud]').length })`,
      });
      if (!st.result.value.hasApp && st.result.value.hosts === 0) {
        exitedCleanly = true;
        break;
      }
    }
    console.log("BOOT_MODE_CHECK:", JSON.stringify({ ...bootMid, exitedCleanly, jsExcs: errs.filter((e) => e.startsWith("EXC:")) }));

    // 5) Scrollable page viewport-done check (WITHOUT flushing below-fold tasks):
    //    when backlog() === 0 && !mouse -> cursors must fly bottom-right & drain to 0;
    //    when mouse enters -> cursors return & orbit!
    errs.length = 0;
    await cdp.send("Page.navigate", { url: "http://127.0.0.1:4183/demo/index.html" });
    await sleep(600);
    await cdp.send("Runtime.evaluate", { expression: wasmCode });
    await cdp.send("Runtime.evaluate", { expression: lgCode });
    await cdp.send("Runtime.evaluate", { expression: grooveCode });
    await cdp.send("Runtime.evaluate", { expression: swarmCode });
    for (let i = 0; i < 45; i++) {
      await sleep(200);
      const st = await cdp.send("Runtime.evaluate", {
        returnByValue: true,
        expression: `(() => {
          const a = window.__swarmRebuild?.app;
          const e = a?.engine;
          if (!e) return false;
          if (e.started) e.speed = 4;
          return e.started && e.backlog() === 0 && e.cursors.every(c => !c.task);
        })()`,
      });
      if (st.result?.value) break;
    }
    await cdp.send("Runtime.evaluate", { expression: `(() => { const e = window.__swarmRebuild?.app?.engine; if (e) e.mouse = null; })()` });
    let zeroAfterLeave = false;
    for (let i = 0; i < 30; i++) {
      await sleep(120);
      const st = await cdp.send("Runtime.evaluate", {
        returnByValue: true,
        expression: `window.__swarmRebuild?.app?.engine?.cursors?.length ?? -1`,
      });
      if (st.result?.value === 0) { zeroAfterLeave = true; break; }
    }
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 640, y: 380 });
    await sleep(700);
    const orbitRes = await cdp.send("Runtime.evaluate", {
      returnByValue: true,
      expression: `(() => { const e = window.__swarmRebuild?.app?.engine; return e ? { hasMouse: !!e.mouse, cursorsReturned: e.cursors.length } : null; })()`,
    });
    console.log("POST_COMPLETE_ORBIT_CHECK:", JSON.stringify({ zeroAfterLeave, ...orbitRes.result?.value, jsExcs: errs.filter((e) => e.startsWith("EXC:")) }));

    // 6) skipIntro direct build check
    errs.length = 0;
    await cdp.send("Page.navigate", { url: "http://127.0.0.1:4183/demo/index.html" });
    await sleep(500);
    await cdp.send("Runtime.evaluate", {
      expression: `window.__swarmGlassConfig = { skipIntro: true, cursorMin: 4, cursorMax: 16 };`,
    });
    const tSkipStart = Date.now();
    await cdp.send("Runtime.evaluate", { expression: wasmCode });
    await cdp.send("Runtime.evaluate", { expression: lgCode });
    await cdp.send("Runtime.evaluate", { expression: grooveCode });
    await cdp.send("Runtime.evaluate", { expression: swarmCode });
    let skipStartedMs = -1;
    let skipIntroGone = false;
    for (let i = 0; i < 30; i++) {
      await sleep(100);
      const st = await cdp.send("Runtime.evaluate", {
        returnByValue: true,
        expression: `(() => { const a = window.__swarmRebuild?.app; return { started: !!a?.engine?.started, gone: !!a?.view?.intro?.classList?.contains("gone"), max: a?.engine?.density?.max }; })()`,
      });
      if (st.result?.value?.started) {
        skipStartedMs = Date.now() - tSkipStart;
        skipIntroGone = !!st.result.value.gone;
        break;
      }
    }
    console.log("SKIP_INTRO_CHECK:", JSON.stringify({ skipStartedMs, skipIntroGone, jsExcs: errs.filter((e) => e.startsWith("EXC:")) }));

    cdp.close();
  } finally {
    try { chrome.kill(); } catch (_) {}
    try { srv.closeAllConnections && srv.closeAllConnections(); } catch (_) {}
    srv.close();
    await sleep(350);
    try { fs.rmSync(prof, { recursive: true, force: true }); } catch (_) {}
    process.exit(0);
  }
})();
