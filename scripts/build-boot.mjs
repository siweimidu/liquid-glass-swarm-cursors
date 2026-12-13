import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const extDir = path.join(rootDir, "swarm-rebuild");
const distDir = path.join(rootDir, "dist");
const skillAssetDir = path.join(rootDir, "skills", "liquid-glass-page-boot", "assets");
const dshDir = path.join(rootDir, "deepseek-harness-plugin");

fs.mkdirSync(distDir, { recursive: true });
fs.mkdirSync(skillAssetDir, { recursive: true });
fs.mkdirSync(dshDir, { recursive: true });

const dispFiles = ["disp-card.png", "disp-hud.png", "disp-badge.png", "disp-lens.png"];
const dispAssets = {};
for (const name of dispFiles) {
  const p = path.join(extDir, "assets", name);
  if (fs.existsSync(p)) {
    dispAssets[name] = "data:image/png;base64," + fs.readFileSync(p).toString("base64");
  }
}

const parts = ["wasm-bridge.js", "liquid-glass.js", "groove-audio.js", "swarm.js"].map((file) => {
  const code = fs.readFileSync(path.join(extDir, file), "utf8").replace(/\r\n/g, "\n");
  return `// ---- ${file} ----\n${code}`;
});

function buildBundle({ dshPoller = false } = {}) {
  const dshWatcher = dshPoller
    ? `
  // DeepSeek Harness 工作区监听：当 AI 写入或修改网页后，自动跳转到预览页或刷新并重播零按钮动画
  (function installDshWatcher() {
    var prefix = window.__LG_DSH_PREFIX__;
    if (!prefix) return;
    var lastVer = null;
    async function poll() {
      try {
        var res = await fetch(prefix + "/__version", { cache: "no-store" });
        if (res.ok) {
          var raw = (await res.text()).trim();
          var v = raw;
          try {
            var obj = JSON.parse(raw);
            if (obj && typeof obj.v === "string") v = obj.v;
          } catch (_) {}
          if (lastVer !== null && v && v !== lastVer) {
            if (window.__SWARM_SKIP__) {
              location.href = prefix + "/";
              return;
            }
            location.reload();
            return;
          }
          if (v) lastVer = v;
        }
      } catch (_) {}
      setTimeout(poll, 900);
    }
    setTimeout(poll, 900);
  })();`
    : "";

  return `/*
 * Liquid Glass Cursors v26.12.13 — 零按钮网页启动动画单文件包
 * 由 scripts/build-boot.mjs 自动构建，纯前端零外部依赖（内含 Rust/WASM 物理内核 + 液态玻璃 SDF + 双通道音频）
 */
(function () {
  "use strict";
  if (window.__swarmRebuild && window.__swarmRebuild.app) return;

  function boot() {
    if (window.__SWARM_SKIP__) {
${dshPoller ? dshWatcher : ""}
      return;
    }
    if (window.__swarmBootTriggered) return;
    window.__swarmBootTriggered = true;
    if (typeof window.__swarmBootMode === "undefined") window.__swarmBootMode = true;
    window.__swarmBootConfig = Object.assign({ autoExitMs: 450, soundOn: false }, window.__swarmBootConfig || {});
    window.__swarmGlassConfig = Object.assign({
      preset: "clear",
      theme: "auto",
      cursorStyle: "crystal",
      soundPack: "groove",
      swarmDensity: "standard",
      refraction: true,
      dispersion: true,
      showRulers: true,
      ripples: true,
      musicOn: false,
      typingOn: false,
      recordShowHud: false,
    }, window.__swarmGlassConfig || {});
    window.__swarmDispAssets = Object.assign(${JSON.stringify(dispAssets)}, window.__swarmDispAssets || {});

${parts.join("\n\n")}
${dshWatcher}
  }

  if (document.body) {
    boot();
  } else {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  }
})();
`;
}

const standalone = buildBundle({ dshPoller: false });
const dshRuntime = buildBundle({ dshPoller: true });

fs.writeFileSync(path.join(distDir, "liquid-glass-boot.js"), standalone, "utf8");
fs.writeFileSync(path.join(skillAssetDir, "liquid-glass-boot.js"), standalone, "utf8");
fs.writeFileSync(path.join(dshDir, "runtime.js"), dshRuntime, "utf8");

console.log(
  `Built liquid-glass-boot.js (${(standalone.length / 1024).toFixed(1)} KB) and deepseek-harness-plugin/runtime.js (${(dshRuntime.length / 1024).toFixed(1)} KB)`
);
