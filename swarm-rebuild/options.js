// 自动触发权限与液态玻璃光学/双音频设置（全中文版）
// 兼容 Chrome 扩展存储与独立浏览器页面预览（localStorage 兜底）。

const ALL = ["<all_urls>"];
const $ = (s) => document.querySelector(s);
const radios = [...document.querySelectorAll('input[name="mode"]')];
const presetRadios = [...document.querySelectorAll('input[name="preset"]')];
const themeRadios = [...document.querySelectorAll('input[name="theme"]')];
const densityRadios = [...document.querySelectorAll('input[name="density"]')];
const chkRefract = $("#opt-refraction");
const chkDisp = $("#opt-dispersion");
const chkRulers = $("#opt-rulers");
const chkRipples = $("#opt-ripples");
const chkMusic = $("#opt-music");
const chkTyping = $("#opt-typing");
const chkRecordHud = $("#opt-record-hud");
let current = "off";

const DEFAULT_GLASS = {
  preset: "clear",
  theme: "auto",
  swarmDensity: "standard",
  refraction: true,
  dispersion: true,
  showRulers: true,
  ripples: true,
  musicOn: true,
  typingOn: true,
  recordShowHud: false,
};

const hasChromeStorage = typeof chrome !== "undefined" && !!chrome.storage && !!chrome.storage.local;
const patternsFor = (host) => (/^[\d.]+$|^localhost$/.test(host) ? [`*://${host}/*`] : [`*://${host}/*`, `*://*.${host}/*`]);

function parseHost(text) {
  const t = text.trim();
  if (!t) return null;
  try {
    const u = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(t) ? t : `https://${t}`);
    if (!/^https?:$/.test(u.protocol) || !u.hostname || u.hostname.includes("*")) return null;
    if (!u.hostname.includes(".") && u.hostname !== "localhost") return null;
    return u.hostname.replace(/^www\./, "");
  } catch (_) {
    return null;
  }
}

async function grantedSites() {
  const { origins = [] } = await chrome.permissions.getAll();
  const sites = new Map();
  for (const o of origins) {
    const m = o.match(/^(?:\*|https?):\/\/(?:\*\.)?([^/*]+)\/\*$/);
    if (m) sites.set(m[1], [...(sites.get(m[1]) || []), o]);
  }
  return new Map([...sites].sort(([a], [b]) => a.localeCompare(b)));
}

async function revoke(origins) {
  for (const o of origins) {
    try {
      await chrome.permissions.remove({ origins: [o] });
    } catch (_) {}
  }
  const { origins: left = [] } = await chrome.permissions.getAll();
  return !origins.some((o) => left.includes(o));
}

const say = (text) => ($("#status").textContent = text);

async function render() {
  ({ autoplay: current = "off" } = await chrome.storage.local.get("autoplay"));
  for (const r of radios) r.checked = r.value === current;
  $("#sites").hidden = current !== "sites";
  const list = $("#list");
  list.textContent = "";
  const sites = await grantedSites();
  if (!sites.size) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "暂未添加任何网站。";
    list.append(li);
  }
  for (const [host, origins] of sites) {
    const li = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = host;
    const rm = document.createElement("button");
    rm.type = "button";
    rm.textContent = "移除";
    rm.addEventListener("click", async () => {
      say((await revoke(origins)) ? `已移除 ${host}。` : `Chrome 仍保留了对 ${host} 的访问权限，请在扩展管理中修改。`);
      render();
    });
    li.append(name, rm);
    list.append(li);
  }
}

async function setMode(mode) {
  if (!hasChromeStorage || !chrome.permissions) return;
  try {
    if (mode === "all" && !(await chrome.permissions.request({ origins: ALL }))) {
      say("未获得权限，设置未更改。");
      return;
    }
    if (mode === "sites") await revoke(ALL);
    const revoked = mode !== "off" || (await revoke((await chrome.permissions.getAll()).origins || []));
    await chrome.storage.local.set({ autoplay: mode });
    say(
      mode === "off"
        ? revoked
          ? "已切换为仅手动点击运行，并收回网站访问权限。"
          : "已切换为仅手动点击运行（部分浏览器保留权限可在扩展详情中管理）。"
        : mode === "all"
          ? "已开启：将在所有打开的网页自动重塑。"
          : "请在下方添加需要自动重塑的网站域名。"
    );
  } finally {
    render();
  }
}

for (const r of radios) r.addEventListener("change", () => r.checked && setMode(r.value));

$("#add").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!hasChromeStorage || !chrome.permissions) return;
  const host = parseHost($("#host").value);
  if (!host) {
    say("请输入有效的域名，例如 apple.com。");
    return;
  }
  const ok = await chrome.permissions.request({ origins: patternsFor(host) });
  if (!ok) {
    say(`未能获得 ${host} 的访问权限。`);
    return;
  }
  $("#host").value = "";
  if (current !== "sites") await chrome.storage.local.set({ autoplay: "sites" });
  say(`已添加 ${host} 到自动重塑列表。`);
  render();
});

async function loadGlassConfig() {
  if (hasChromeStorage) {
    const { glassConfig } = await chrome.storage.local.get("glassConfig");
    return { ...DEFAULT_GLASS, ...(glassConfig || {}) };
  }
  try {
    const raw = localStorage.getItem("swarm_glass_config");
    return { ...DEFAULT_GLASS, ...(raw ? JSON.parse(raw) : {}) };
  } catch (_) {
    return { ...DEFAULT_GLASS };
  }
}

async function storeGlassConfig(cfg) {
  if (hasChromeStorage) {
    await chrome.storage.local.set({ glassConfig: cfg });
  } else {
    try {
      localStorage.setItem("swarm_glass_config", JSON.stringify(cfg));
    } catch (_) {}
  }
}

async function renderGlass() {
  const cfg = await loadGlassConfig();
  for (const r of presetRadios) r.checked = r.value === cfg.preset;
  for (const r of themeRadios) r.checked = r.value === cfg.theme;
  for (const r of densityRadios) r.checked = r.value === (cfg.swarmDensity || "standard");
  if (chkRefract) chkRefract.checked = !!cfg.refraction;
  if (chkDisp) {
    chkDisp.checked = !!cfg.dispersion;
    chkDisp.disabled = !cfg.refraction;
  }
  if (chkRulers) chkRulers.checked = !!cfg.showRulers;
  if (chkRipples) chkRipples.checked = !!cfg.ripples;
  if (chkMusic) chkMusic.checked = !!cfg.musicOn;
  if (chkTyping) chkTyping.checked = !!cfg.typingOn;
  if (chkRecordHud) chkRecordHud.checked = !!cfg.recordShowHud;
}

async function saveGlass(patch) {
  const cur = await loadGlassConfig();
  const next = { ...cur, ...patch };
  if (patch.preset === "minimal" && patch.showRulers === undefined) next.showRulers = false;
  else if ((patch.preset === "clear" || patch.preset === "frosted") && patch.showRulers === undefined) next.showRulers = true;
  await storeGlassConfig(next);
  await renderGlass();
  say("液态玻璃光学与音频设置已保存。");
}

for (const r of presetRadios) r.addEventListener("change", () => r.checked && saveGlass({ preset: r.value }));
for (const r of themeRadios) r.addEventListener("change", () => r.checked && saveGlass({ theme: r.value }));
for (const r of densityRadios) r.addEventListener("change", () => r.checked && saveGlass({ swarmDensity: r.value }));
if (chkRefract) chkRefract.addEventListener("change", () => saveGlass({ refraction: chkRefract.checked }));
if (chkDisp) chkDisp.addEventListener("change", () => saveGlass({ dispersion: chkDisp.checked }));
if (chkRulers) chkRulers.addEventListener("change", () => saveGlass({ showRulers: chkRulers.checked }));
if (chkRipples) chkRipples.addEventListener("change", () => saveGlass({ ripples: chkRipples.checked }));
if (chkMusic) chkMusic.addEventListener("change", () => saveGlass({ musicOn: chkMusic.checked }));
if (chkTyping) chkTyping.addEventListener("change", () => saveGlass({ typingOn: chkTyping.checked }));
if (chkRecordHud) chkRecordHud.addEventListener("change", () => saveGlass({ recordShowHud: chkRecordHud.checked }));

renderGlass();
if (hasChromeStorage && chrome.permissions) {
  render();
}
