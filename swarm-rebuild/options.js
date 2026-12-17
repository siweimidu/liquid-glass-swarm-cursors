// 自动触发权限与液态玻璃光学/双音频设置（全中文版）
// 兼容 Chrome 扩展存储与独立浏览器页面预览（localStorage 兜底）。

const ALL = ["<all_urls>"];
const $ = (s) => document.querySelector(s);
function normalizePackName(raw, fallback = "自定义扩展包") {
  if (typeof raw !== "string") return fallback;
  let s = raw;
  try { s = s.normalize("NFC"); } catch (_) {}
  s = s.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return fallback;
  const cps = Array.from(s);
  if (cps.length > 40) return cps.slice(0, 39).join("") + "…";
  return s;
}
const radios = [...document.querySelectorAll('input[name="mode"]')];
const presetRadios = [...document.querySelectorAll('input[name="preset"]')];
const themeRadios = [...document.querySelectorAll('input[name="theme"]')];
const cursorStyleRadios = [...document.querySelectorAll('input[name="cursorStyle"]')];
const soundPackRadios = [...document.querySelectorAll('input[name="soundPack"]')];
const densityRadios = [...document.querySelectorAll('input[name="density"]')];
const rngCMin = $("#opt-cmin-rng");
const numCMin = $("#opt-cmin-num");
const rngCMax = $("#opt-cmax-rng");
const numCMax = $("#opt-cmax-num");
const rngCScale = $("#opt-cscale-rng");
const lblCScale = $("#lbl-cscale");
const chkSkipIntro = $("#opt-skip-intro");
const chkRefract = $("#opt-refraction");
const chkDisp = $("#opt-dispersion");
const chkRulers = $("#opt-rulers");
const chkRipples = $("#opt-ripples");
const chkPenCursor = $("#opt-pen-cursor");
const chkCrossCursor = $("#opt-cross-cursor");
const chkMusic = $("#opt-music");
const chkTyping = $("#opt-typing");
const rngMusicVol = $("#opt-music-vol");
const rngTypingVol = $("#opt-typing-vol");
const lblMusicVol = $("#lbl-mvol");
const lblTypingVol = $("#lbl-tvol");
const inpCustomMusic = $("#opt-custom-music");
const inpCustomTyping = $("#opt-custom-typing");
const fileCustomMusic = $("#file-custom-music");
const fileCustomTyping = $("#file-custom-typing");
const clrCustomMusic = $("#clr-custom-music");
const clrCustomTyping = $("#clr-custom-typing");
const chkRecordHud = $("#opt-record-hud");
const chkRecordScroll = $("#opt-record-scroll");
const fileCustomPack = $("#file-custom-pack");
const dlSamplePack = $("#dl-sample-pack");
const clrCustomPack = $("#clr-custom-pack");
const lblCustomPack = $("#lbl-custom-pack");
let current = "off";

const DEFAULT_GLASS = {
  preset: "clear",
  theme: "auto",
  cursorStyle: "crystal",
  cursorScale: 1.2,
  soundPack: "groove",
  swarmDensity: "standard",
  cursorMin: 4,
  cursorMax: 24,
  skipIntro: false,
  refraction: true,
  dispersion: true,
  showRulers: true,
  ripples: true,
  showPenCursor: true,
  showCrossCursor: true,
  musicOn: true,
  typingOn: true,
  musicVol: 0.85,
  typingVol: 0.95,
  customMusicUrl: "",
  customTypingUrl: "",
  recordShowHud: false,
  recordAutoScroll: true,
  customPackJson: "",
  savedSkins: [],
  activeSkinId: "",
  savedSoundPacks: [],
  activeSoundPackId: "",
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
  for (const r of cursorStyleRadios) r.checked = r.value === (cfg.cursorStyle || "crystal");
  for (const r of soundPackRadios) r.checked = r.value === (cfg.soundPack || "groove");
  for (const r of densityRadios) r.checked = r.value === (cfg.swarmDensity || "standard");
  const cmin = Math.max(1, Math.min(120, Math.round(typeof cfg.cursorMin === "number" ? cfg.cursorMin : 4)));
  const cmax = Math.max(cmin, Math.min(120, Math.round(typeof cfg.cursorMax === "number" ? cfg.cursorMax : 24)));
  if (rngCMin) rngCMin.value = String(Math.min(60, cmin));
  if (numCMin) numCMin.value = String(cmin);
  if (rngCMax) rngCMax.value = String(cmax);
  if (numCMax) numCMax.value = String(cmax);
  const cscale = Math.max(0.7, Math.min(2.0, typeof cfg.cursorScale === "number" ? cfg.cursorScale : 1.2));
  if (rngCScale) rngCScale.value = String(Math.round(cscale * 100));
  if (lblCScale) lblCScale.textContent = `${cscale.toFixed(2).replace(/\.?0+$/, "")}×`;
  if (chkSkipIntro) chkSkipIntro.checked = !!cfg.skipIntro;
  if (chkRefract) chkRefract.checked = !!cfg.refraction;
  if (chkDisp) {
    chkDisp.checked = !!cfg.dispersion;
    chkDisp.disabled = !cfg.refraction;
  }
  if (chkRulers) chkRulers.checked = !!cfg.showRulers;
  if (chkRipples) chkRipples.checked = !!cfg.ripples;
  if (chkPenCursor) chkPenCursor.checked = cfg.showPenCursor !== false;
  if (chkCrossCursor) chkCrossCursor.checked = cfg.showCrossCursor !== false;
  if (chkMusic) chkMusic.checked = !!cfg.musicOn;
  if (chkTyping) chkTyping.checked = !!cfg.typingOn;
  const mv = Math.round((typeof cfg.musicVol === "number" ? cfg.musicVol : 0.85) * 100);
  const tv = Math.round((typeof cfg.typingVol === "number" ? cfg.typingVol : 0.95) * 100);
  if (rngMusicVol) rngMusicVol.value = String(mv);
  if (lblMusicVol) lblMusicVol.textContent = `${mv}%`;
  if (rngTypingVol) rngTypingVol.value = String(tv);
  if (lblTypingVol) lblTypingVol.textContent = `${tv}%`;
  if (inpCustomMusic) {
    const u = cfg.customMusicUrl || "";
    inpCustomMusic.value = u.startsWith("data:") ? "[已载入本地音频]" : u;
  }
  if (inpCustomTyping) {
    const u = cfg.customTypingUrl || "";
    inpCustomTyping.value = u.startsWith("data:") ? "[已载入本地音效]" : u;
  }
  if (chkRecordHud) chkRecordHud.checked = !!cfg.recordShowHud;
  if (chkRecordScroll) chkRecordScroll.checked = cfg.recordAutoScroll !== false;
  if (lblCustomPack) {
    const skins = Array.isArray(cfg.savedSkins) ? cfg.savedSkins : [];
    const sounds = Array.isArray(cfg.savedSoundPacks) ? cfg.savedSoundPacks : [];
    if (skins.length || sounds.length) {
      const parts = [];
      if (skins.length) parts.push(`已持久保存 ${skins.length} 套皮肤（${skins.map((s) => s.name).join(" / ")}）`);
      if (sounds.length) parts.push(`已持久保存 ${sounds.length} 套音效包（${sounds.map((p) => p.name).join(" / ")}）`);
      lblCustomPack.textContent = parts.join("；");
    } else {
      lblCustomPack.textContent = "支持官方 JSON 皮肤/音效包格式或标准 W3C SVG 光标文件（导入后自动本地持久化保存）";
    }
  }
}

async function saveGlass(patch) {
  const cur = await loadGlassConfig();
  const next = { ...cur, ...patch };
  if (patch.preset === "minimal" && patch.showRulers === undefined) next.showRulers = false;
  else if ((patch.preset === "clear" || patch.preset === "frosted") && patch.showRulers === undefined) next.showRulers = true;
  await storeGlassConfig(next);
  await renderGlass();
  say("液态玻璃光学、光标与音频设置已保存。");
}

function bindLocalAudioFile(inputEl, fieldKey) {
  if (!inputEl) return;
  inputEl.addEventListener("change", () => {
    const file = inputEl.files && inputEl.files[0];
    inputEl.value = "";
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      say("音频文件超过 2MB，建议使用外置 URL 或压缩后上传。");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") saveGlass({ [fieldKey]: reader.result });
    };
    reader.readAsDataURL(file);
  });
}

for (const r of presetRadios) r.addEventListener("change", () => r.checked && saveGlass({ preset: r.value }));
for (const r of themeRadios) r.addEventListener("change", () => r.checked && saveGlass({ theme: r.value }));
for (const r of cursorStyleRadios) r.addEventListener("change", () => r.checked && saveGlass({ cursorStyle: r.value }));
for (const r of soundPackRadios) r.addEventListener("change", () => r.checked && saveGlass({ soundPack: r.value }));
const PRESET_BOUNDS = {
  standard: [4, 24],
  dense: [8, 48],
  mega: [12, 72],
  ultra: [16, 120],
};
for (const r of densityRadios) {
  r.addEventListener("change", () => {
    if (!r.checked) return;
    const b = PRESET_BOUNDS[r.value] || [4, 24];
    saveGlass({ swarmDensity: r.value, cursorMin: b[0], cursorMax: b[1] });
  });
}
async function updateBounds(nextMin, nextMax, changed) {
  const cur = await loadGlassConfig();
  let cmin = Math.max(1, Math.min(120, Math.round(nextMin ?? cur.cursorMin ?? 4)));
  let cmax = Math.max(1, Math.min(120, Math.round(nextMax ?? cur.cursorMax ?? 24)));
  if (changed === "min" && cmin > cmax) cmax = cmin;
  if (changed === "max" && cmax < cmin) cmin = cmax;
  if (cmax < cmin) cmax = cmin;
  await saveGlass({ cursorMin: cmin, cursorMax: cmax });
}
if (rngCMin) rngCMin.addEventListener("input", () => updateBounds(Number(rngCMin.value), undefined, "min"));
if (numCMin) numCMin.addEventListener("change", () => updateBounds(Number(numCMin.value), undefined, "min"));
if (rngCMax) rngCMax.addEventListener("input", () => updateBounds(undefined, Number(rngCMax.value), "max"));
if (numCMax) numCMax.addEventListener("change", () => updateBounds(undefined, Number(numCMax.value), "max"));
if (rngCScale) {
  rngCScale.addEventListener("input", () => {
    const val = Math.max(0.7, Math.min(2.0, Math.round(Number(rngCScale.value)) / 100));
    if (lblCScale) lblCScale.textContent = `${val.toFixed(2).replace(/\.?0+$/, "")}×`;
    saveGlass({ cursorScale: val });
  });
}
if (chkSkipIntro) chkSkipIntro.addEventListener("change", () => saveGlass({ skipIntro: chkSkipIntro.checked }));
if (chkRefract) chkRefract.addEventListener("change", () => saveGlass({ refraction: chkRefract.checked }));
if (chkDisp) chkDisp.addEventListener("change", () => saveGlass({ dispersion: chkDisp.checked }));
if (chkRulers) chkRulers.addEventListener("change", () => saveGlass({ showRulers: chkRulers.checked }));
if (chkRipples) chkRipples.addEventListener("change", () => saveGlass({ ripples: chkRipples.checked }));
if (chkPenCursor) chkPenCursor.addEventListener("change", () => saveGlass({ showPenCursor: chkPenCursor.checked }));
if (chkCrossCursor) chkCrossCursor.addEventListener("change", () => saveGlass({ showCrossCursor: chkCrossCursor.checked }));
if (chkMusic) chkMusic.addEventListener("change", () => saveGlass({ musicOn: chkMusic.checked }));
if (chkTyping) chkTyping.addEventListener("change", () => saveGlass({ typingOn: chkTyping.checked }));
if (rngMusicVol) {
  rngMusicVol.addEventListener("input", () => {
    if (lblMusicVol) lblMusicVol.textContent = `${rngMusicVol.value}%`;
    saveGlass({ musicVol: Number(rngMusicVol.value) / 100 });
  });
}
if (rngTypingVol) {
  rngTypingVol.addEventListener("input", () => {
    if (lblTypingVol) lblTypingVol.textContent = `${rngTypingVol.value}%`;
    saveGlass({ typingVol: Number(rngTypingVol.value) / 100 });
  });
}
if (inpCustomMusic) {
  inpCustomMusic.addEventListener("change", () => {
    const val = inpCustomMusic.value.trim();
    if (val === "[已载入本地音频]") return;
    saveGlass({ customMusicUrl: val });
  });
}
if (inpCustomTyping) {
  inpCustomTyping.addEventListener("change", () => {
    const val = inpCustomTyping.value.trim();
    if (val === "[已载入本地音效]") return;
    saveGlass({ customTypingUrl: val });
  });
}
bindLocalAudioFile(fileCustomMusic, "customMusicUrl");
bindLocalAudioFile(fileCustomTyping, "customTypingUrl");
if (clrCustomMusic) clrCustomMusic.addEventListener("click", () => saveGlass({ customMusicUrl: "" }));
if (clrCustomTyping) clrCustomTyping.addEventListener("click", () => saveGlass({ customTypingUrl: "" }));
if (chkRecordHud) chkRecordHud.addEventListener("change", () => saveGlass({ recordShowHud: chkRecordHud.checked }));
if (chkRecordScroll) chkRecordScroll.addEventListener("change", () => saveGlass({ recordAutoScroll: chkRecordScroll.checked }));
if (fileCustomPack) {
  fileCustomPack.addEventListener("change", () => {
    const file = fileCustomPack.files && fileCustomPack.files[0];
    fileCustomPack.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const text = typeof reader.result === "string" ? reader.result.trim() : "";
      if (!text) return;
      const cur = await loadGlassConfig();
      const skins = Array.isArray(cur.savedSkins) ? [...cur.savedSkins] : [];
      const sounds = Array.isArray(cur.savedSoundPacks) ? [...cur.savedSoundPacks] : [];
      if (/^\s*(<\?xml[\s\S]*?\?>\s*)?<svg[\s>]/i.test(text) || /\.svg$/i.test(file.name)) {
        const name = normalizePackName((file.name || "").replace(/\.svg$/i, ""), "自定义 SVG 光标");
        const existingIdx = skins.findIndex((s) => s.name === name);
        const id = existingIdx >= 0 ? skins[existingIdx].id : `skin_${Date.now().toString(36)}`;
        const entry = { id, name, svg: text, hotspot: [5, 4] };
        if (existingIdx >= 0) skins[existingIdx] = entry;
        else skins.push(entry);
        saveGlass({ customPackJson: text, savedSkins: skins.slice(-16), activeSkinId: id, cursorStyle: "custom" });
        say(`已导入并本地保存 SVG 皮肤：${name}`);
        return;
      }
      try {
        const obj = JSON.parse(text);
        if (!obj || typeof obj !== "object" || (!obj.cursor && !obj.audio)) {
          say("JSON 格式不符合规范：请包含 cursor 或 audio 字段。");
          return;
        }
        const name = normalizePackName(typeof obj.name === "string" ? obj.name : file.name.replace(/\.json$/i, ""), "自定义扩展包");
        const patch = { customPackJson: text };
        if (obj.cursor && obj.cursor.svg) {
          const existingIdx = skins.findIndex((s) => s.name === name);
          const id = existingIdx >= 0 ? skins[existingIdx].id : `skin_${Date.now().toString(36)}`;
          const hs = Array.isArray(obj.cursor.hotspot) && obj.cursor.hotspot.length >= 2 ? [Number(obj.cursor.hotspot[0]) || 5, Number(obj.cursor.hotspot[1]) || 4] : [5, 4];
          const entry = { id, name, svg: obj.cursor.svg, hotspot: hs };
          if (existingIdx >= 0) skins[existingIdx] = entry;
          else skins.push(entry);
          patch.savedSkins = skins.slice(-16);
          patch.activeSkinId = id;
          patch.cursorStyle = "custom";
        }
        if (obj.audio && typeof obj.audio === "object" && ((obj.audio.musicUrl || "").trim() || (obj.audio.typingUrl || "").trim())) {
          const existingIdx = sounds.findIndex((p) => p.name === name);
          const id = existingIdx >= 0 ? sounds[existingIdx].id : `snd_${Date.now().toString(36)}`;
          const bpm = Number(obj.audio.bpm);
          const entry = {
            id,
            name,
            bpm: Number.isFinite(bpm) && bpm >= 60 && bpm <= 200 ? Math.round(bpm) : 120,
            musicUrl: typeof obj.audio.musicUrl === "string" ? obj.audio.musicUrl.trim() : "",
            typingUrl: typeof obj.audio.typingUrl === "string" ? obj.audio.typingUrl.trim() : "",
          };
          if (existingIdx >= 0) sounds[existingIdx] = entry;
          else sounds.push(entry);
          patch.savedSoundPacks = sounds.slice(-16);
          patch.activeSoundPackId = id;
          patch.soundPack = "custom";
          if (entry.musicUrl) patch.customMusicUrl = entry.musicUrl;
          if (entry.typingUrl) patch.customTypingUrl = entry.typingUrl;
        }
        saveGlass(patch);
        say(`已导入并本地持久化保存扩展包：${name}`);
      } catch (_) {
        say("导入失败：请提供合法的 JSON 或 W3C SVG 文件。");
      }
    };
    reader.readAsText(file);
  });
}
if (dlSamplePack) {
  dlSamplePack.addEventListener("click", () => {
    const sample = JSON.stringify(
      {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        format: "liquid-glass-cursors-pack/v1",
        name: "冰晶棱镜示例包 (Crystal Prism Pack)",
        cursor: {
          hotspot: [5, 4],
          svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#e0f2fe" stop-opacity="0.95"/><stop offset="50%" stop-color="#7dd3fc" stop-opacity="0.72"/><stop offset="100%" stop-color="#38bdf8" stop-opacity="0.92"/></linearGradient></defs><path d="M5 4 L21 10 L14 13 L11 21 Z" fill="url(#g)" stroke="#ffffff" stroke-width="1.4" stroke-linejoin="round"/></svg>',
        },
        audio: { bpm: 118, musicUrl: "", typingUrl: "" },
      },
      null,
      2
    );
    const blob = new Blob([sample], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "liquid-glass-pack-sample.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  });
}
if (clrCustomPack) {
  clrCustomPack.addEventListener("click", () => saveGlass({ customPackJson: "", savedSkins: [], activeSkinId: "", savedSoundPacks: [], activeSoundPackId: "", cursorStyle: "crystal", soundPack: "groove" }));
}

renderGlass();
if (hasChromeStorage && chrome.permissions) {
  render();
}
