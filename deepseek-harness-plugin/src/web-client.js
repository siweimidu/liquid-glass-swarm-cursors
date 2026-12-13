/*
 * DeepSeek Harness (dsh) Web 客户端天蓝透明白玻璃悬浮控制模块
 * 当在 DSH Web 界面中启用本插件的 client.platform = "web" 入口时，
 * 在页面右下角提供一键切换纯净录制预设与双通道音频配置的天蓝玻璃胶囊按钮。
 */
export function mountLiquidGlassButton(options = {}) {
  if (typeof document === "undefined") return null;
  const old = document.querySelector("[data-dsh-liquid-glass]");
  if (old) old.remove();

  const state = {
    recordShowHud: !!options.recordShowHud,
    musicOn: options.musicOn !== false,
    typingOn: options.typingOn !== false,
    density: options.swarmDensity || "dense",
  };

  const host = document.createElement("div");
  host.setAttribute("data-dsh-liquid-glass", "");
  host.style.cssText =
    "position:fixed;right:20px;bottom:20px;z-index:2147483000;font-family:-apple-system,'PingFang SC','Microsoft YaHei UI',sans-serif;";
  const root = host.attachShadow({ mode: "open" });

  root.innerHTML = `
    <style>
      .pill {
        display: flex; align-items: center; gap: 8px;
        padding: 8px 14px; border-radius: 999px;
        background: linear-gradient(155deg, rgba(125,211,252,0.34), rgba(255,255,255,0.68));
        backdrop-filter: blur(20px) saturate(185%);
        -webkit-backdrop-filter: blur(20px) saturate(185%);
        border: 1px solid rgba(255,255,255,0.88);
        box-shadow: 0 12px 32px rgba(14,165,233,0.22), inset 0 1px 0 rgba(255,255,255,0.9);
        color: #0369a1; font-size: 12px; font-weight: 600;
        user-select: none;
      }
      button {
        all: unset; cursor: pointer; padding: 5px 10px; border-radius: 999px;
        background: rgba(255,255,255,0.55); border: 1px solid rgba(255,255,255,0.85);
        color: #0284c7; transition: transform .14s ease, background .18s ease;
      }
      button:hover { background: rgba(255,255,255,0.9); }
      button:active { transform: scale(0.95); }
      .dot { width: 8px; height: 8px; border-radius: 50%; background: #0ea5e9; box-shadow: 0 0 8px rgba(14,165,233,0.7); }
    </style>
    <div class="pill">
      <span class="dot"></span>
      <span>Liquid Glass</span>
      <button data-act="hud">${state.recordShowHud ? "成片含栏" : "成片无栏"}</button>
      <button data-act="trigger">同步配置</button>
    </div>
  `;

  root.querySelector('[data-act="hud"]').addEventListener("click", (e) => {
    state.recordShowHud = !state.recordShowHud;
    e.currentTarget.textContent = state.recordShowHud ? "成片含栏" : "成片无栏";
  });

  root.querySelector('[data-act="trigger"]').addEventListener("click", () => {
    const cfg = {
      preset: "clear",
      theme: "auto",
      swarmDensity: state.density,
      recordShowHud: state.recordShowHud,
      musicOn: state.musicOn,
      typingOn: state.typingOn,
    };
    window.__swarmGlassConfig = cfg;
    window.dispatchEvent(new CustomEvent("dsh:liquid-glass-config", { detail: cfg }));
  });

  document.body.appendChild(host);
  return { host, getConfig: () => ({ ...state }) };
}

export default { mountLiquidGlassButton };
