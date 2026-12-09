import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const ICONS_DIR = path.join(ROOT, "swarm-rebuild", "icons");
const REC_DIR = path.join(ROOT, "recordings");
const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const FFMPEG = "D:\\ruanjian\\ffmpeg\\bin\\ffmpeg.exe";
const FFPROBE = "D:\\ruanjian\\ffmpeg\\bin\\ffprobe.exe";

const CURSOR_PATH = "M0 0 L0 40 L10 31 L17 46 L24 43 L17 28 L30 28 Z";

const BIG_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 128 128">
  <defs>
    <radialGradient id="bgGrad" cx="50%" cy="30%" r="74%">
      <stop offset="0%" stop-color="#435272"/>
      <stop offset="65%" stop-color="#222b40"/>
      <stop offset="100%" stop-color="#131927"/>
    </radialGradient>
    <linearGradient id="topHighlight" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.44"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="innerBevel" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.46"/>
      <stop offset="48%" stop-color="#ffffff" stop-opacity="0.06"/>
      <stop offset="100%" stop-color="#8ce1ff" stop-opacity="0.34"/>
    </linearGradient>
    <linearGradient id="glassRim" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.9"/>
      <stop offset="50%" stop-color="#ffffff" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#b6e9ff" stop-opacity="0.58"/>
    </linearGradient>
    <linearGradient id="arrowFill" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.96"/>
      <stop offset="55%" stop-color="#eef5ff" stop-opacity="0.72"/>
      <stop offset="100%" stop-color="#cfe4ff" stop-opacity="0.62"/>
    </linearGradient>
    <linearGradient id="arrowSpec" x1="0" y1="0" x2="1" y2="0.6">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.55"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
    <clipPath id="squircleClip">
      <rect x="8" y="8" width="112" height="112" rx="28"/>
    </clipPath>
    <filter id="glowBlur" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="14"/>
    </filter>
    <filter id="arrowShadow" x="-40%" y="-40%" width="180%" height="180%">
      <feDropShadow dx="0" dy="2.5" stdDeviation="3" flood-color="#0a1020" flood-opacity="0.24"/>
    </filter>
  </defs>
  <rect x="8" y="8" width="112" height="112" rx="28" fill="url(#bgGrad)"/>
  <g clip-path="url(#squircleClip)">
    <g filter="url(#glowBlur)">
      <circle cx="30" cy="100" r="34" fill="#5ee7ff" opacity="0.58"/>
      <circle cx="100" cy="28" r="30" fill="#a78bfa" opacity="0.52"/>
    </g>
    <rect x="13" y="11" width="102" height="44" rx="21" fill="url(#topHighlight)"/>
    <rect x="10.5" y="10.5" width="107" height="107" rx="25.5" fill="none" stroke="url(#innerBevel)" stroke-width="3.6"/>
    <path d="M 30 116.5 Q 64 120 98 116.5" fill="none" stroke="#8ce1ff" stroke-opacity="0.42" stroke-width="2" stroke-linecap="round"/>
    <path d="M 10 38 A 26 26 0 0 1 36 10" fill="none" stroke="#5ee7ff" stroke-opacity="0.55" stroke-width="1.3" stroke-linecap="round"/>
    <path d="M 92 118 A 26 26 0 0 0 118 90" fill="none" stroke="#ff73d0" stroke-opacity="0.45" stroke-width="1.3" stroke-linecap="round"/>
  </g>
  <rect x="9.25" y="9.25" width="109.5" height="109.5" rx="26.75" fill="none" stroke="url(#glassRim)" stroke-width="2.4"/>
  <g transform="translate(46.8 36) scale(1.2)" opacity="0.58">
    <path d="${CURSOR_PATH}" fill="#5ee7ff"/>
  </g>
  <g transform="translate(49.2 36) scale(1.2)" opacity="0.46">
    <path d="${CURSOR_PATH}" fill="#ff5ec8"/>
  </g>
  <g transform="translate(48 36) scale(1.2)" filter="url(#arrowShadow)">
    <path d="${CURSOR_PATH}" fill="url(#arrowFill)" stroke="rgba(255,255,255,0.95)" stroke-width="1.15" stroke-linejoin="round"/>
    <path d="M1 2 L1 37 L10 29 L17 44 L17 26 L27 26 Z" fill="url(#arrowSpec)" opacity="0.45"/>
    <path d="M3 6 L3 30 M3 6 L24 25" fill="none" stroke="#ffffff" stroke-opacity="0.72" stroke-width="0.95" stroke-linecap="round"/>
  </g>
</svg>`;

const SMALL_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 128 128">
  <defs>
    <radialGradient id="bgGradSm" cx="50%" cy="30%" r="74%">
      <stop offset="0%" stop-color="#455475"/>
      <stop offset="100%" stop-color="#192133"/>
    </radialGradient>
    <linearGradient id="glassRimSm" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.92"/>
      <stop offset="50%" stop-color="#ffffff" stop-opacity="0.42"/>
      <stop offset="100%" stop-color="#b8ebff" stop-opacity="0.65"/>
    </linearGradient>
    <filter id="arrowShadowSm" x="-40%" y="-40%" width="180%" height="180%">
      <feDropShadow dx="0" dy="1.5" stdDeviation="1.4" flood-color="#080d18" flood-opacity="0.32"/>
    </filter>
  </defs>
  <rect x="6" y="6" width="116" height="116" rx="28" fill="url(#bgGradSm)"/>
  <rect x="8.5" y="8.5" width="111" height="111" rx="25.5" fill="none" stroke="url(#glassRimSm)" stroke-width="4.5"/>
  <g transform="translate(42 30) scale(1.58)" filter="url(#arrowShadowSm)">
    <path d="${CURSOR_PATH}" fill="#ffffff" stroke="#ffffff" stroke-width="1.2" stroke-linejoin="round"/>
  </g>
</svg>`;

function isCornerTransparent(pngPath) {
  const out = execFileSync(
    "python",
    ["-c", `import struct,zlib,sys; data=open(sys.argv[1],'rb').read(); p=8; raw=b''; w=h=ct=0
while p<len(data):
    ln=struct.unpack('>I',data[p:p+4])[0]; tp=data[p+4:p+8]; bd=data[p+8:p+8+ln]; p+=12+ln
    if tp==b'IHDR': w,h,bdp,ct=struct.unpack('>IIBB',bd[:10])
    elif tp==b'IDAT': raw+=bd
dec=zlib.decompress(raw); print(ct, dec[4] if ct==6 else 255)`, pngPath],
    { encoding: "utf8" }
  ).trim();
  const [ct, alpha] = out.split(/\s+/).map(Number);
  return ct === 6 && alpha === 0;
}

async function renderTransparentViaCdp(htmlPath, outPng, portBase) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ico-cdp-"));
  const ch = spawn(
    CHROME,
    [
      "--headless=new",
      "--disable-gpu",
      `--remote-debugging-port=${portBase}`,
      `--user-data-dir=${dir}`,
      "--window-size=512,512",
      "--no-first-run",
      "file:///" + htmlPath.replace(/\\/g, "/"),
    ],
    { stdio: "ignore" }
  );
  let targets;
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${portBase}/json`);
      targets = await r.json();
      if (targets.length) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 120));
  }
  const ws = new WebSocket(targets[0].webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  let id = 0;
  const send = (method, params = {}) =>
    new Promise((res) => {
      const i = ++id;
      const fn = (e) => {
        const d = JSON.parse(e.data);
        if (d.id === i) {
          ws.removeEventListener("message", fn);
          res(d.result);
        }
      };
      ws.addEventListener("message", fn);
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  await send("Page.enable");
  await send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
  await new Promise((r) => setTimeout(r, 250));
  const shot = await send("Page.captureScreenshot", { format: "png", omitBackground: true });
  fs.writeFileSync(outPng, Buffer.from(shot.data, "base64"));
  ws.close();
  ch.kill();
  setTimeout(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }, 250);
}

async function renderSvgTo512(svg, name, tmpDir, portBase) {
  const htmlPath = path.join(tmpDir, `${name}.html`);
  const pngPath = path.join(tmpDir, `${name}.png`);
  fs.writeFileSync(htmlPath, `<!doctype html><html><body style="margin:0;background:transparent">${svg}</body></html>`);
  execFileSync(
    CHROME,
    [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      "--default-background-color=00000000",
      "--window-size=512,512",
      `--screenshot=${pngPath}`,
      "file:///" + htmlPath.replace(/\\/g, "/"),
    ],
    { stdio: "ignore" }
  );
  if (!isCornerTransparent(pngPath)) {
    await renderTransparentViaCdp(htmlPath, pngPath, portBase);
  }
  return pngPath;
}

(async () => {
  fs.mkdirSync(ICONS_DIR, { recursive: true });
  fs.mkdirSync(REC_DIR, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lg-icons-"));

  const big512 = await renderSvgTo512(BIG_SVG, "big512", tmpDir, 9241);
  const small512 = await renderSvgTo512(SMALL_SVG, "small512", tmpDir, 9242);

  const scale = (src, sz, outName) => {
    const out = path.join(ICONS_DIR, outName);
    execFileSync(FFMPEG, ["-y", "-i", src, "-vf", `scale=${sz}:${sz}:flags=lanczos`, "-pix_fmt", "rgba", out], { stdio: "ignore" });
    return out;
  };

  const f128 = scale(big512, 128, "icon128.png");
  const f48 = scale(big512, 48, "icon48.png");
  const f32 = scale(small512, 32, "icon32.png");
  const f16 = scale(small512, 16, "icon16.png");

  for (const fp of [f16, f32, f48, f128]) {
    const probe = execFileSync(FFPROBE, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,pix_fmt", "-of", "csv=p=0", fp], { encoding: "utf8" }).trim();
    console.log(path.basename(fp), probe, "bytes=" + fs.statSync(fp).size);
  }

  const b64 = (fp) => "data:image/png;base64," + fs.readFileSync(fp).toString("base64");
  const desc = "点一下图标，一群透明的玻璃小鼠标会把当前网页拆开，再跟着节拍一笔一笔重新画出来，还有清脆的打字声。快捷键 Alt+Shift+S。";
  const row = (bg, label, dark = false) => `
    <div style="display:flex;align-items:center;gap:22px;padding:12px 18px;border-radius:14px;background:${bg};color:${dark ? "#e8eaed" : "#202124"};border:1px solid ${dark ? "rgba(255,255,255,0.12)" : "#e0e3e7"}">
      <div style="width:110px;font-size:12px;font-weight:600;opacity:0.75">${label}</div>
      <div style="display:flex;align-items:center;gap:22px">
        <div style="display:flex;flex-direction:column;align-items:center;gap:4px"><img src="${b64(f16)}" width="16" height="16"><span style="font-size:10px;opacity:0.65">16</span></div>
        <div style="display:flex;flex-direction:column;align-items:center;gap:4px"><img src="${b64(f32)}" width="32" height="32"><span style="font-size:10px;opacity:0.65">32</span></div>
        <div style="display:flex;flex-direction:column;align-items:center;gap:4px"><img src="${b64(f48)}" width="48" height="48"><span style="font-size:10px;opacity:0.65">48</span></div>
        <div style="display:flex;flex-direction:column;align-items:center;gap:4px"><img src="${b64(f128)}" width="64" height="64"><span style="font-size:10px;opacity:0.65">128</span></div>
      </div>
    </div>`;

  const previewHtml = `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;padding:24px;font-family:-apple-system,'Microsoft YaHei UI',sans-serif;background:#eef2f7;width:900px;height:420px;box-sizing:border-box;display:flex;gap:20px;align-items:stretch">
    <div style="flex:1.15;display:flex;flex-direction:column;gap:12px;justify-content:center">
      ${row("#ffffff", "纯白底 #FFFFFF")}
      ${row("#f1f3f4", "浅灰顶栏 #F1F3F4")}
      ${row("#202124", "深色模式 #202124", true)}
    </div>
    <div style="flex:0.95;background:#ffffff;border-radius:16px;padding:18px 20px;box-shadow:0 4px 16px rgba(15,23,42,0.08);border:1px solid #e2e8f0;display:flex;flex-direction:column;justify-content:space-between">
      <div style="font-size:11px;color:#64748b;font-weight:600">chrome://extensions/ 扩展卡片预览</div>
      <div style="display:flex;gap:14px;align-items:flex-start;margin:10px 0">
        <img src="${b64(f128)}" width="56" height="56" style="flex-shrink:0">
        <div>
          <div style="font-size:15px;font-weight:600;color:#1e293b">Liquid Glass Cursors <span style="color:#64748b;font-weight:400;font-size:13px">4.1.0</span></div>
          <div style="margin-top:6px;font-size:12.5px;line-height:1.55;color:#475569">${desc}</div>
        </div>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;padding-top:10px;border-top:1px solid #f1f5f9">
        <div style="display:flex;gap:8px">
          <span style="padding:5px 12px;border:1px solid #cbd5e1;border-radius:999px;font-size:12px;color:#1a73e8">详情</span>
          <span style="padding:5px 12px;border:1px solid #cbd5e1;border-radius:999px;font-size:12px;color:#1a73e8">移除</span>
        </div>
        <div style="width:34px;height:18px;border-radius:999px;background:#1a73e8;position:relative"><div style="width:14px;height:14px;border-radius:50%;background:#fff;position:absolute;right:2px;top:2px"></div></div>
      </div>
    </div>
  </body></html>`;

  const prevHtmlPath = path.join(tmpDir, "preview.html");
  const prevPngPath = path.join(REC_DIR, "icon-preview.png");
  fs.writeFileSync(prevHtmlPath, previewHtml);
  execFileSync(
    CHROME,
    ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--window-size=900,420", `--screenshot=${prevPngPath}`, "file:///" + prevHtmlPath.replace(/\\/g, "/")],
    { stdio: "ignore" }
  );
  console.log("PREVIEW_PNG:", prevPngPath, fs.statSync(prevPngPath).size);

  setTimeout(() => { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {} }, 250);
})();
