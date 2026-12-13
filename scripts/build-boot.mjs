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
  // DeepSeek Harness 工作区监听 + AI 改完自动视觉冒烟质检 (Visual Smoke Test)
  (function installDshWatcher() {
    var prefix = window.__LG_DSH_PREFIX__;
    if (!prefix) return;
    var jsErrors = [];
    window.addEventListener("error", function (ev) {
      if (ev && ev.message) jsErrors.push("JS 报错: " + String(ev.message).slice(0, 80));
    });
    window.addEventListener("unhandledrejection", function (ev) {
      var msg = ev && ev.reason ? (ev.reason.message || String(ev.reason)) : "Promise 异常";
      jsErrors.push("异步异常: " + String(msg).slice(0, 80));
    });

    function runVisualSmokeTest() {
      if (window.__SWARM_SKIP__) return;
      var issues = [];
      for (var i = 0; i < jsErrors.length && i < 4; i++) issues.push(jsErrors[i]);
      try {
        var textLen = ((document.body && document.body.innerText) || "").trim().length;
        var mediaCount = document.querySelectorAll("img, svg, canvas, video").length;
        if (textLen === 0 && mediaCount === 0) {
          issues.push("页面白屏：未检测到可见文本或图像/画布元素");
        }
        var overflow = document.documentElement.scrollWidth - window.innerWidth;
        if (overflow > 8) {
          issues.push("水平溢出：页面宽度超出视口 " + Math.round(overflow) + "px");
        }
        var brokenImgs = 0;
        var imgs = document.querySelectorAll("img");
        for (var j = 0; j < imgs.length; j++) {
          if (imgs[j].complete && imgs[j].naturalWidth === 0 && imgs[j].getAttribute("src")) brokenImgs++;
        }
        if (brokenImgs > 0) issues.push("破损图片：发现 " + brokenImgs + " 张图片加载失败");
        var collapsed = 0;
        var landmarks = document.querySelectorAll("header, main, h1, nav");
        for (var k = 0; k < landmarks.length; k++) {
          var el = landmarks[k];
          var cs = getComputedStyle(el);
          if (cs.display === "none" || cs.visibility === "hidden") continue;
          var r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) collapsed++;
        }
        if (collapsed > 0) issues.push("布局塌陷：发现 " + collapsed + " 个核心区块尺寸为 0");
      } catch (_) {}

      var report = {
        ok: issues.length === 0,
        issues: issues,
        ts: Date.now(),
        src: window.__SWARM_SRC__ || "",
      };
      window.__dshVisualAudit = report;

      try {
        var old = document.querySelector("[data-dsh-audit-pill]");
        if (old) old.remove();
        var host = document.createElement("div");
        host.setAttribute("data-dsh-audit-pill", "");
        host.setAttribute("data-swarm-ignore", "");
        host.style.cssText =
          "position:fixed;top:12px;right:12px;z-index:2147483645;max-width:320px;font:500 12px/1.4 -apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei UI',sans-serif;" +
          "color:" + (report.ok ? "#065f46" : "#991b1b") + ";background:" + (report.ok ? "rgba(236,253,245,0.88)" : "rgba(254,242,242,0.92)") + ";" +
          "backdrop-filter:blur(16px) saturate(180%);-webkit-backdrop-filter:blur(16px) saturate(180%);" +
          "border:1px solid " + (report.ok ? "rgba(16,185,129,0.42)" : "rgba(239,68,68,0.45)") + ";" +
          "border-radius:14px;padding:7px 12px;box-shadow:0 8px 24px rgba(0,0,0,0.14);cursor:pointer;transition:opacity .35s ease;";
        var head = document.createElement("div");
        head.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:8px;font-weight:600;";
        head.textContent = report.ok
          ? "✓ 视觉冒烟质检通过 · 0 异常"
          : "⚠ 渲染质检发现 " + issues.length + " 项异常";
        host.appendChild(head);
        if (!report.ok) {
          var list = document.createElement("ul");
          list.style.cssText = "margin:6px 0 0;padding-left:16px;font-weight:400;font-size:11.5px;display:none;";
          for (var n = 0; n < issues.length; n++) {
            var li = document.createElement("li");
            li.textContent = issues[n];
            list.appendChild(li);
          }
          host.appendChild(list);
          host.addEventListener("click", function () {
            list.style.display = list.style.display === "none" ? "block" : "none";
          });
        } else {
          host.addEventListener("click", function () { host.remove(); });
          setTimeout(function () {
            host.style.opacity = "0";
            setTimeout(function () { try { host.remove(); } catch (_) {} }, 400);
          }, 3600);
        }
        document.documentElement.appendChild(host);
      } catch (_) {}
    }

    if (!window.__SWARM_SKIP__) {
      var auditDone = false;
      var checkComplete = setInterval(function () {
        var inst = window.__swarmRebuild && window.__swarmRebuild.app;
        if (!auditDone && (!inst || inst.complete)) {
          auditDone = true;
          clearInterval(checkComplete);
          setTimeout(runVisualSmokeTest, 350);
        }
      }, 250);
      setTimeout(function () {
        if (!auditDone) {
          auditDone = true;
          clearInterval(checkComplete);
          runVisualSmokeTest();
        }
      }, 4200);
    }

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
