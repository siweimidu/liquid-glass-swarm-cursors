/*
 * 液态玻璃光学引擎（Liquid Glass Optics Engine v4.0）
 *
 * 复刻苹果 iOS 26 / macOS Tahoe 高级液态玻璃美学：
 * 1. 宽曲率倒角折射 + 鲜明三通道 RGB 棱镜分光色散 + 中性灰防伪影垫底（0 边缘蓝线）
 * 2. Chrome 扩展下优先通过 chrome.runtime.getURL("assets/disp-*.png") 加载静态贴图，100% 免疫严格 img-src CSP
 * 3. Canvas2D 离屏纯无色多切面水晶玻璃游标精灵图集（烘焙投影，支撑 500 并发游标零卡顿）
 */
(() => {
  "use strict";

  const DENSITY_PROFILES = Object.freeze({
    standard: Object.freeze({ min: 4, max: 24, flock: 20, intro: 14 }),
    dense: Object.freeze({ min: 8, max: 48, flock: 28, intro: 20 }),
    mega: Object.freeze({ min: 12, max: 72, flock: 36, intro: 26 }),
    ultra: Object.freeze({ min: 16, max: 120, flock: 36, intro: 32 }),
  });

  const CURSOR_STYLES = Object.freeze(["crystal", "classic-glass", "vision", "sky-glass", "rainbow", "gold-glass", "custom"]);
  const RAINBOW_COLORS = Object.freeze([
    "#0D99FF", "#FF3B30", "#34C759", "#AF52DE", "#FF9500",
    "#FF2D55", "#00C7BE", "#5856D6", "#EAB308", "#06B6D4",
  ]);
  const SOUND_PACKS = Object.freeze(["groove", "upstream", "lofi", "星云漫步", "天际和鸣", "原野追逐", "custom"]);

  const DEFAULT_CONFIG = Object.freeze({
    preset: "clear",          // "clear" | "frosted" | "minimal"
    theme: "auto",            // "auto" | "light" | "dark"
    swarmDensity: "standard", // "standard" (24) | "dense" (48) | "mega" (72) | "ultra" (120)
    cursorMin: 4,             // 游标数量下限（1..120）
    cursorMax: 24,            // 游标数量上限（cursorMin..120，与标准档位 24 一致）
    skipIntro: false,         // 是否跳过开场围绕网站图标旋转动画，直接建站
    cursorStyle: "crystal",   // "crystal" | "classic-glass" | "vision" | "sky-glass" | "custom"
    cursorScale: 1.2,         // 游标显示缩放倍率 (0.7..2.0，默认 1.2× 更清晰)
    soundPack: "groove",      // "groove" | "upstream" | "lofi" | "custom"
    musicVol: 0.85,           // 背景音乐音量 (0..1)
    typingVol: 0.95,          // 打字与点击音效音量 (0..1)
    customMusicUrl: "",       // 自定义背景音乐 DataURL 或 URL
    customTypingUrl: "",      // 自定义打字音效 DataURL 或 URL
    refraction: true,         // 宽曲率边缘 SDF 透镜折射
    dispersion: true,         // 边缘棱镜 RGB 分光色散
    showRulers: true,         // 自适应极薄液态玻璃标尺
    ripples: true,            // 点击与落位晶莹波纹
    showPenCursor: true,      // 绘制线条/路径时显示钢笔光标（默认开启）
    showCrossCursor: true,    // 拉框/测距时显示十字准星光标（默认开启）
    musicOn: true,            // 128 BPM 律动背景音乐 (M)
    typingOn: true,           // 打字与点击交互音效 (K)
    recordShowHud: false,     // 录制视频中是否包含底部控制栏 (默认否: 屏幕可见但成片纯净)
    recordAutoScroll: true,   // 录屏时自动滚动直至整个页面重构完成 (默认开启)
    customPackJson: "",       // 兼容旧版单包字段
    savedSkins: [],           // 持久化保存的自定义游标皮肤列表 [{ id, name, svg, hotspot }]
    activeSkinId: "",         // 当前选中的自定义皮肤 ID
    savedSoundPacks: [],      // 持久化保存的自定义音效包列表 [{ id, name, bpm, musicUrl, typingUrl }]
    activeSoundPackId: "",    // 当前选中的自定义音效包 ID
  });

  const SAMPLE_PACK_JSON = JSON.stringify(
    {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      format: "liquid-glass-cursors-pack/v1",
      name: "冰晶棱镜示例包 (Crystal Prism Pack)",
      cursor: {
        hotspot: [5, 4],
        svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#e0f2fe" stop-opacity="0.95"/><stop offset="50%" stop-color="#7dd3fc" stop-opacity="0.72"/><stop offset="100%" stop-color="#38bdf8" stop-opacity="0.92"/></linearGradient></defs><path d="M5 4 L21 10 L14 13 L11 21 Z" fill="url(#g)" stroke="#ffffff" stroke-width="1.4" stroke-linejoin="round"/></svg>',
      },
      audio: {
        bpm: 118,
        musicUrl: "",
        typingUrl: "",
      },
    },
    null,
    2
  );

  function sanitizeSvgMarkup(raw) {
    if (typeof raw !== "string") return "";
    const trimmed = raw.trim();
    if (!/<svg[\s>]/i.test(trimmed)) return "";
    // 严格遵循 W3C SVG 安全净化：剔除 script / foreignObject / 事件属性 / javascript: URI
    let clean = trimmed
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "")
      .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
      .replace(/javascript\s*:/gi, "");
    if (!/xmlns\s*=/i.test(clean)) {
      clean = clean.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    }
    return clean;
  }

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

  function parseCustomPack(rawText, filename = "") {
    if (typeof rawText !== "string" || !rawText.trim()) return null;
    const text = rawText.trim();
    // 1. 直接导入 W3C 标准 .svg 文件作为自定义游标皮肤
    if (/^\s*(<\?xml[\s\S]*?\?>\s*)?<svg[\s>]/i.test(text) || /\.svg$/i.test(filename)) {
      const svg = sanitizeSvgMarkup(text);
      if (!svg) return null;
      const baseName = normalizePackName((filename || "").replace(/\.svg$/i, ""), "自定义 SVG 光标");
      return {
        format: "liquid-glass-cursors-pack/v1",
        name: baseName,
        cursor: { svg, hotspot: [5, 4] },
        audio: null,
      };
    }
    // 2. 导入标准 JSON 皮肤/音效包
    try {
      const obj = JSON.parse(text);
      if (!obj || typeof obj !== "object") return null;
      let cursor = null;
      if (obj.cursor && typeof obj.cursor === "object" && typeof obj.cursor.svg === "string") {
        const svg = sanitizeSvgMarkup(obj.cursor.svg);
        if (svg) {
          const hs = Array.isArray(obj.cursor.hotspot) && obj.cursor.hotspot.length >= 2
            ? [Number(obj.cursor.hotspot[0]) || 5, Number(obj.cursor.hotspot[1]) || 4]
            : [5, 4];
          cursor = { svg, hotspot: hs };
        }
      }
      let audio = null;
      if (obj.audio && typeof obj.audio === "object") {
        const bpm = Number(obj.audio.bpm);
        audio = {
          bpm: Number.isFinite(bpm) && bpm >= 60 && bpm <= 200 ? Math.round(bpm) : 120,
          musicUrl: typeof obj.audio.musicUrl === "string" ? obj.audio.musicUrl.trim() : "",
          typingUrl: typeof obj.audio.typingUrl === "string" ? obj.audio.typingUrl.trim() : "",
        };
      }
      if (!cursor && !audio) return null;
      return {
        format: obj.format || "liquid-glass-cursors-pack/v1",
        name: normalizePackName(obj.name, "自定义扩展包"),
        cursor,
        audio,
      };
    } catch (_) {
      return null;
    }
  }

  const PRESETS = Object.freeze({
    clear: {
      hudBlur: 1.6,
      boxBlur: 1.2,
      refractionScale: 1.0,
      dispersionSpread: 0.18,
      saturate: 1.24,
      showRulers: true,
    },
    frosted: {
      hudBlur: 4.0,
      boxBlur: 3.2,
      refractionScale: 0.92,
      dispersionSpread: 0.12,
      saturate: 1.32,
      showRulers: true,
    },
    minimal: {
      hudBlur: 1.4,
      boxBlur: 0.8,
      refractionScale: 0.88,
      dispersionSpread: 0.14,
      saturate: 1.18,
      showRulers: false,
    },
  });

  const DISP_SPECS = Object.freeze({
    pill: { file: "disp-pill.png", width: 320, height: 72, radius: 36, refractionHeight: 28, depthEffect: 0.34, edgeMagnify: 0.22 },
    sq: { file: "disp-box-sq.png", width: 224, height: 224, radius: 38, refractionHeight: 30, depthEffect: 0.3, edgeMagnify: 0.18 },
    wide: { file: "disp-box-wide.png", width: 320, height: 192, radius: 28, refractionHeight: 26, depthEffect: 0.26, edgeMagnify: 0.16 },
    tall: { file: "disp-box-tall.png", width: 192, height: 320, radius: 28, refractionHeight: 26, depthEffect: 0.26, edgeMagnify: 0.16 },
  });

  function sanitizeConfig(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const preset = src.preset in PRESETS ? src.preset : DEFAULT_CONFIG.preset;
    const theme = src.theme === "light" || src.theme === "dark" || src.theme === "auto" ? src.theme : DEFAULT_CONFIG.theme;
    const swarmDensity = src.swarmDensity in DENSITY_PROFILES ? src.swarmDensity : DEFAULT_CONFIG.swarmDensity;
    const baseProf = DENSITY_PROFILES[swarmDensity];
    const rawMin = typeof src.cursorMin === "number" && !Number.isNaN(src.cursorMin) ? Math.round(src.cursorMin) : baseProf.min;
    let cursorMin = Math.max(1, Math.min(120, rawMin));
    const rawMax = typeof src.cursorMax === "number" && !Number.isNaN(src.cursorMax) ? Math.round(src.cursorMax) : baseProf.max;
    let cursorMax = Math.max(cursorMin, Math.min(120, rawMax));
    // 旧版默认把 cursorMax 写成 32（和「轻量 24」的档位文案不一致）：老存档的 4/32 视为未自定义，回落档位
    if (swarmDensity === "standard" && cursorMin === 4 && cursorMax === 32) {
      cursorMin = baseProf.min;
      cursorMax = baseProf.max;
    }
    const skipIntro = typeof src.skipIntro === "boolean" ? src.skipIntro : DEFAULT_CONFIG.skipIntro;
    const cursorStyle = CURSOR_STYLES.includes(src.cursorStyle) ? src.cursorStyle : DEFAULT_CONFIG.cursorStyle;
    const cursorScale =
      typeof src.cursorScale === "number" && !Number.isNaN(src.cursorScale)
        ? Math.max(0.7, Math.min(2.0, Math.round(src.cursorScale * 20) / 20))
        : DEFAULT_CONFIG.cursorScale;
    const soundPack = SOUND_PACKS.includes(src.soundPack) ? src.soundPack : DEFAULT_CONFIG.soundPack;
    const musicVol = typeof src.musicVol === "number" && !Number.isNaN(src.musicVol) ? Math.max(0, Math.min(1, src.musicVol)) : DEFAULT_CONFIG.musicVol;
    const typingVol = typeof src.typingVol === "number" && !Number.isNaN(src.typingVol) ? Math.max(0, Math.min(1, src.typingVol)) : DEFAULT_CONFIG.typingVol;
    const customMusicUrl = typeof src.customMusicUrl === "string" ? src.customMusicUrl.trim() : "";
    const customTypingUrl = typeof src.customTypingUrl === "string" ? src.customTypingUrl.trim() : "";
    const refraction = typeof src.refraction === "boolean" ? src.refraction : DEFAULT_CONFIG.refraction;
    const dispersion = typeof src.dispersion === "boolean" ? src.dispersion : DEFAULT_CONFIG.dispersion;
    const showRulers =
      typeof src.showRulers === "boolean"
        ? src.showRulers
        : preset === "minimal"
          ? false
          : DEFAULT_CONFIG.showRulers;
    const ripples = typeof src.ripples === "boolean" ? src.ripples : DEFAULT_CONFIG.ripples;
    const showPenCursor = typeof src.showPenCursor === "boolean" ? src.showPenCursor : DEFAULT_CONFIG.showPenCursor;
    const showCrossCursor = typeof src.showCrossCursor === "boolean" ? src.showCrossCursor : DEFAULT_CONFIG.showCrossCursor;
    const musicOn = typeof src.musicOn === "boolean" ? src.musicOn : DEFAULT_CONFIG.musicOn;
    const typingOn = typeof src.typingOn === "boolean" ? src.typingOn : DEFAULT_CONFIG.typingOn;
    const recordShowHud = typeof src.recordShowHud === "boolean" ? src.recordShowHud : DEFAULT_CONFIG.recordShowHud;
    const recordAutoScroll = typeof src.recordAutoScroll === "boolean" ? src.recordAutoScroll : DEFAULT_CONFIG.recordAutoScroll;
    const customPackJson = typeof src.customPackJson === "string" ? src.customPackJson : "";
    const savedSkins = Array.isArray(src.savedSkins)
      ? src.savedSkins
          .filter((s) => s && typeof s === "object" && typeof s.svg === "string")
          .slice(0, 16)
          .map((s, idx) => ({
            id: typeof s.id === "string" && s.id ? s.id : `skin_${idx + 1}`,
            name: typeof s.name === "string" && s.name.trim() ? s.name.trim().slice(0, 28) : `自定义皮肤 ${idx + 1}`,
            svg: sanitizeSvgMarkup(s.svg),
            hotspot: Array.isArray(s.hotspot) && s.hotspot.length >= 2 ? [Number(s.hotspot[0]) || 5, Number(s.hotspot[1]) || 4] : [5, 4],
          }))
          .filter((s) => !!s.svg)
      : [];
    const activeSkinId = typeof src.activeSkinId === "string" ? src.activeSkinId : "";
    const savedSoundPacks = Array.isArray(src.savedSoundPacks)
      ? src.savedSoundPacks
          .filter((p) => p && typeof p === "object")
          .slice(0, 16)
          .map((p, idx) => ({
            id: typeof p.id === "string" && p.id ? p.id : `snd_${idx + 1}`,
            name: typeof p.name === "string" && p.name.trim() ? p.name.trim().slice(0, 28) : `自定义音效 ${idx + 1}`,
            bpm: Number.isFinite(Number(p.bpm)) && Number(p.bpm) >= 60 && Number(p.bpm) <= 200 ? Math.round(Number(p.bpm)) : 120,
            musicUrl: typeof p.musicUrl === "string" ? p.musicUrl.trim() : "",
            typingUrl: typeof p.typingUrl === "string" ? p.typingUrl.trim() : "",
          }))
      : [];
    const activeSoundPackId = typeof src.activeSoundPackId === "string" ? src.activeSoundPackId : "";
    return {
      preset,
      theme,
      swarmDensity,
      cursorMin,
      cursorMax,
      skipIntro,
      cursorStyle,
      cursorScale,
      soundPack,
      musicVol,
      typingVol,
      customMusicUrl,
      customTypingUrl,
      refraction,
      dispersion,
      showRulers,
      ripples,
      showPenCursor,
      showCrossCursor,
      musicOn,
      typingOn,
      recordShowHud,
      recordAutoScroll,
      customPackJson,
      savedSkins,
      activeSkinId,
      savedSoundPacks,
      activeSoundPackId,
    };
  }

  function sdRoundedRect(x, y, hx, hy, r) {
    const cx = Math.abs(x) - (hx - r);
    const cy = Math.abs(y) - (hy - r);
    const ox = Math.max(cx, 0);
    const oy = Math.max(cy, 0);
    return Math.hypot(ox, oy) - r + Math.min(Math.max(cx, cy), 0);
  }

  function gradSdRoundedRect(x, y, hx, hy, r) {
    const cx = Math.abs(x) - (hx - r);
    const cy = Math.abs(y) - (hy - r);
    const sx = x >= 0 ? 1 : -1;
    const sy = y >= 0 ? 1 : -1;
    if (cx >= 0 || cy >= 0) {
      const ox = Math.max(cx, 0);
      const oy = Math.max(cy, 0);
      const len = Math.hypot(ox, oy) || 1;
      return [sx * (ox / len), sy * (oy / len)];
    }
    const gx = cy <= cx ? 1 : 0;
    return [sx * gx, sy * (1 - gx)];
  }

  function smoothstep(edge0, edge1, x) {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  }

  function circleMapSteep(x) {
    const c = Math.max(0, Math.min(0.975, x));
    return 1 - Math.sqrt(Math.max(0, 1 - c * c));
  }

  const dispCache = new Map();

  function buildDisplacementDataURI(spec) {
    const { width, height, radius, refractionHeight, depthEffect, edgeMagnify = 0 } = spec;
    const wasm = window.__swarmWasm;
    const useWasm = !!(wasm && wasm.isWasm);
    const key = `${width}x${height}:${radius}:${refractionHeight}:${depthEffect}:${edgeMagnify}:${useWasm ? "w" : "j"}`;
    if (dispCache.has(key)) return dispCache.get(key);

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");

    if (wasm && typeof wasm.generateDisplacementRGBA === "function") {
      const rgba = wasm.generateDisplacementRGBA(width, height, radius, refractionHeight, depthEffect, edgeMagnify);
      if (rgba && rgba.length === width * height * 4) {
        ctx.putImageData(new ImageData(rgba, width, height), 0, 0);
        const uri = canvas.toDataURL("image/png");
        dispCache.set(key, uri);
        return uri;
      }
    }

    const img = ctx.createImageData(width, height);
    const data = img.data;
    const hx = width * 0.5;
    const hy = height * 0.5;
    const r = Math.min(radius, hx, hy);
    const gradR = Math.min(r * 1.45, Math.min(hx, hy));

    for (let py = 0; py < height; py++) {
      const cy = py + 0.5 - hy;
      for (let px = 0; px < width; px++) {
        const cx = px + 0.5 - hx;
        const idx = (py * width + px) * 4;
        const sd = sdRoundedRect(cx, cy, hx, hy, r);

        if (sd >= 0) {
          data[idx] = 128;
          data[idx + 1] = 128;
          data[idx + 2] = 128;
          data[idx + 3] = 255;
          continue;
        }

        const innerDist = -sd;
        let vx = 0;
        let vy = 0;

        if (innerDist < refractionHeight) {
          const t = 1 - innerDist / refractionHeight;
          const outerFeather = smoothstep(0, 1.5, innerDist);
          const innerFeather = smoothstep(0, 3.0, refractionHeight - innerDist);
          const mag = circleMapSteep(t) * outerFeather * innerFeather;

          const [gx, gy] = gradSdRoundedRect(cx, cy, hx, hy, gradR);
          const cLen = Math.hypot(cx, cy) || 1;
          let dx = gx + depthEffect * (cx / cLen);
          let dy = gy + depthEffect * (cy / cLen);
          const dLen = Math.hypot(dx, dy) || 1;
          dx /= dLen;
          dy /= dLen;

          vx = -mag * dx;
          vy = -mag * dy;
          if (edgeMagnify > 0) {
            const pull = edgeMagnify * (1 - smoothstep(0, refractionHeight, innerDist)) * outerFeather;
            vx += -(cx / hx) * pull;
            vy += -(cy / hy) * pull;
          }
        }

        data[idx] = Math.max(0, Math.min(255, Math.round(128 + vx * 127)));
        data[idx + 1] = Math.max(0, Math.min(255, Math.round(128 + vy * 127)));
        data[idx + 2] = 128;
        data[idx + 3] = 255;
      }
    }

    ctx.putImageData(img, 0, 0);
    const uri = canvas.toDataURL("image/png");
    dispCache.set(key, uri);
    return uri;
  }

  function resolveDispUri(spec) {
    if (window.__swarmDispAssets && window.__swarmDispAssets[spec.file]) {
      return window.__swarmDispAssets[spec.file];
    }
    if (typeof chrome !== "undefined" && chrome.runtime && typeof chrome.runtime.getURL === "function") {
      try {
        return chrome.runtime.getURL(`assets/${spec.file}`);
      } catch (_) {}
    }
    return buildDisplacementDataURI(spec);
  }

  function buildRefractionFilter({ id, dataUri, blurStd, scale, dispersion, dispersionSpread, saturate }) {
    const blur =
      blurStd > 0.05
        ? `<feGaussianBlur in="SourceGraphic" stdDeviation="${blurStd}" result="bg"/>`
        : `<feColorMatrix in="SourceGraphic" type="saturate" values="1" result="bg"/>`;

    // 以中性灰 rgb(128,128,128) 垫底，彻底杜绝亚像素 DPR 下 feImage 边缘形成蓝线伪影
    const disp = `<feFlood flood-color="rgb(128,128,128)" flood-opacity="1" result="neutral"/>
      <feImage href="${dataUri}" preserveAspectRatio="none" x="0%" y="0%" width="100%" height="100%" result="dispRaw"/>
      <feComposite in="dispRaw" in2="neutral" operator="over" result="disp"/>`;

    if (!dispersion || dispersionSpread <= 0) {
      return `<filter id="${id}" x="0%" y="0%" width="100%" height="100%" color-interpolation-filters="sRGB">
        ${blur}
        ${disp}
        <feDisplacementMap in="bg" in2="disp" scale="${scale.toFixed(2)}" xChannelSelector="R" yChannelSelector="G" result="ref"/>
        <feColorMatrix in="ref" type="saturate" values="${saturate}" result="vib"/>
        <feComposite in="vib" in2="SourceGraphic" operator="in"/>
      </filter>`;
    }

    const sR = (scale * (1 + dispersionSpread)).toFixed(2);
    const sG = scale.toFixed(2);
    const sB = (scale * (1 - dispersionSpread)).toFixed(2);

    return `<filter id="${id}" x="0%" y="0%" width="100%" height="100%" color-interpolation-filters="sRGB">
      ${blur}
      ${disp}
      <feDisplacementMap in="bg" in2="disp" scale="${sR}" xChannelSelector="R" yChannelSelector="G" result="dR"/>
      <feColorMatrix in="dR" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="cR"/>
      <feDisplacementMap in="bg" in2="disp" scale="${sG}" xChannelSelector="R" yChannelSelector="G" result="dG"/>
      <feColorMatrix in="dG" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="cG"/>
      <feDisplacementMap in="bg" in2="disp" scale="${sB}" xChannelSelector="R" yChannelSelector="G" result="dB"/>
      <feColorMatrix in="dB" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="cB"/>
      <feBlend in="cR" in2="cG" mode="screen" result="rg"/>
      <feBlend in="rg" in2="cB" mode="screen" result="rgb"/>
      <feColorMatrix in="rgb" type="saturate" values="${saturate}" result="vib"/>
      <feComposite in="vib" in2="SourceGraphic" operator="in"/>
    </filter>`;
  }

  function createDefsMarkup(config) {
    const cfg = sanitizeConfig(config);
    const p = PRESETS[cfg.preset] || PRESETS.clear;
    const disp = cfg.refraction && cfg.dispersion;
    const sMult = cfg.refraction ? p.refractionScale : 0;

    let filters = "";
    if (cfg.refraction) {
      const pillUri = resolveDispUri(DISP_SPECS.pill);
      const sqUri = resolveDispUri(DISP_SPECS.sq);
      const wideUri = resolveDispUri(DISP_SPECS.wide);
      const tallUri = resolveDispUri(DISP_SPECS.tall);

      // 参考图级厚边液态玻璃折射 + 三通道棱镜色散（Top-2 选区与 HUD 胶囊开启全色散，保证震撼光学且 GPU 轻盈）
      filters += buildRefractionFilter({
        id: "lg-hud-pill",
        dataUri: pillUri,
        blurStd: p.hudBlur,
        scale: 48 * sMult,
        dispersion: disp,
        dispersionSpread: p.dispersionSpread,
        saturate: p.saturate,
      });
      filters += buildRefractionFilter({
        id: "lg-box-square",
        dataUri: sqUri,
        blurStd: p.boxBlur,
        scale: 34 * sMult,
        dispersion: disp,
        dispersionSpread: p.dispersionSpread * 0.92,
        saturate: p.saturate,
      });
      filters += buildRefractionFilter({
        id: "lg-box-wide",
        dataUri: wideUri,
        blurStd: p.boxBlur,
        scale: 34 * sMult,
        dispersion: disp,
        dispersionSpread: p.dispersionSpread * 0.92,
        saturate: p.saturate,
      });
      filters += buildRefractionFilter({
        id: "lg-box-tall",
        dataUri: tallUri,
        blurStd: p.boxBlur,
        scale: 34 * sMult,
        dispersion: disp,
        dispersionSpread: p.dispersionSpread * 0.92,
        saturate: p.saturate,
      });
    }

    return `<defs>${filters}</defs>`;
  }

  function pickBoxFilterId(w, h) {
    if (!h || !w) return "lg-box-square";
    const ratio = w / h;
    if (ratio > 1.35) return "lg-box-wide";
    if (ratio < 0.74) return "lg-box-tall";
    return "lg-box-square";
  }

  // --------------------------------------- Canvas2D 离屏 100% 纯无色多切面水晶玻璃游标精灵图集

  const ARROW_PATH =
    "M4.8 3.9 C4.4 3.0 5.1 2.3 6.0 2.7 L20.5 9.3 C21.4 9.7 21.3 11.1 20.3 11.3 L13.9 12.8 C13.4 12.9 13.0 13.3 12.9 13.8 L11.4 20.2 C11.1 21.2 9.8 21.3 9.4 20.4 Z";
  const ARROW_FACET = "M5.3 3.7 L19.6 10.1 L13.1 12.3 Z";
  const SPRITE_PAD = 10;
  const SPRITE_LOGICAL = 28 + SPRITE_PAD * 2;
  const SHAPES = ["arrow", "dup", "pen", "pen-add", "pen-close", "cross", "ibeam", "ew", "ns"];

  function makePath(d) {
    return typeof Path2D !== "undefined" ? new Path2D(d) : null;
  }

  function makePalette(ctx, dark, cursorStyle = "crystal") {
    if (cursorStyle === "classic-glass") {
      const fill = ctx.createLinearGradient(2, 1, 26, 27);
      fill.addColorStop(0, "rgba(28,34,46,0.82)");
      fill.addColorStop(0.55, "rgba(18,22,30,0.72)");
      fill.addColorStop(1, "rgba(15,23,42,0.86)");
      const facet = ctx.createLinearGradient(0, 0, 28, 28);
      facet.addColorStop(0, "rgba(255,255,255,0.42)");
      facet.addColorStop(0.65, "rgba(255,255,255,0.08)");
      facet.addColorStop(1, "rgba(255,255,255,0)");
      return {
        fill,
        facet,
        rim: "rgba(255,255,255,0.96)",
        bevel: "rgba(255,255,255,0.68)",
        stroke: "rgba(255,255,255,0.94)",
        outerHalo: "rgba(255,255,255,0.92)",
        innerGlint: "rgba(255,255,255,0.95)",
      };
    }

    if (cursorStyle === "sky-glass") {
      const fill = ctx.createLinearGradient(2, 1, 26, 27);
      fill.addColorStop(0, "rgba(125,211,252,0.86)");
      fill.addColorStop(0.55, "rgba(56,189,248,0.74)");
      fill.addColorStop(1, "rgba(14,165,233,0.84)");
      const facet = ctx.createLinearGradient(0, 0, 28, 28);
      facet.addColorStop(0, "rgba(255,255,255,0.88)");
      facet.addColorStop(0.6, "rgba(255,255,255,0.22)");
      facet.addColorStop(1, "rgba(255,255,255,0.04)");
      return {
        fill,
        facet,
        rim: "rgba(255,255,255,0.98)",
        bevel: "rgba(255,255,255,0.90)",
        stroke: "rgba(255,255,255,0.96)",
        outerHalo: "rgba(14,165,233,0.45)",
        innerGlint: "rgba(255,255,255,0.98)",
      };
    }

    if (cursorStyle === "gold-glass") {
      const fill = ctx.createLinearGradient(2, 1, 26, 27);
      fill.addColorStop(0, "rgba(254,243,199,0.94)");
      fill.addColorStop(0.45, "rgba(251,191,36,0.80)");
      fill.addColorStop(1, "rgba(217,119,6,0.88)");
      const facet = ctx.createLinearGradient(0, 0, 28, 28);
      facet.addColorStop(0, "rgba(255,255,255,0.92)");
      facet.addColorStop(0.55, "rgba(254,243,199,0.28)");
      facet.addColorStop(1, "rgba(255,255,255,0.04)");
      return {
        fill,
        facet,
        rim: "rgba(255,251,235,0.98)",
        bevel: "rgba(255,255,255,0.92)",
        stroke: "rgba(255,251,235,0.96)",
        outerHalo: "rgba(217,119,6,0.42)",
        innerGlint: "rgba(255,255,255,0.98)",
      };
    }

    if (cursorStyle.startsWith("rainbow:")) {
      const hex = cursorStyle.slice(8) || "#0D99FF";
      const facet = ctx.createLinearGradient(0, 0, 28, 28);
      facet.addColorStop(0, "rgba(255,255,255,0.46)");
      facet.addColorStop(0.65, "rgba(255,255,255,0.06)");
      facet.addColorStop(1, "rgba(0,0,0,0.08)");
      return {
        fill: hex,
        facet,
        rim: "rgba(255,255,255,0.98)",
        bevel: "rgba(255,255,255,0.72)",
        stroke: hex,
        outerHalo: "rgba(255,255,255,0.96)",
        innerGlint: "rgba(255,255,255,0.95)",
      };
    }

    const fill = ctx.createLinearGradient(2, 1, 26, 27);
    if (dark) {
      fill.addColorStop(0, "rgba(255,255,255,0.68)");
      fill.addColorStop(0.42, "rgba(241,245,249,0.28)");
      fill.addColorStop(0.8, "rgba(203,213,225,0.18)");
      fill.addColorStop(1, "rgba(255,255,255,0.48)");
    } else {
      fill.addColorStop(0, "rgba(255,255,255,0.96)");
      fill.addColorStop(0.44, "rgba(235,240,247,0.62)");
      fill.addColorStop(0.76, "rgba(220,228,240,0.48)");
      fill.addColorStop(1, "rgba(255,255,255,0.86)");
    }

    const facet = ctx.createLinearGradient(0, 0, 28, 28);
    facet.addColorStop(0, dark ? "rgba(255,255,255,0.78)" : "rgba(255,255,255,0.98)");
    facet.addColorStop(0.65, "rgba(255,255,255,0.16)");
    facet.addColorStop(1, "rgba(203,213,225,0.06)");

    const rim = ctx.createLinearGradient(0, 0, 28, 28);
    if (dark) {
      rim.addColorStop(0, "rgba(255,255,255,0.96)");
      rim.addColorStop(0.48, "rgba(255,255,255,0.36)");
      rim.addColorStop(1, "rgba(255,255,255,0.72)");
    } else {
      rim.addColorStop(0, "rgba(255,255,255,0.98)");
      rim.addColorStop(0.38, "rgba(71,85,105,0.44)");
      rim.addColorStop(1, "rgba(15,23,42,0.58)");
    }

    const bevel = ctx.createLinearGradient(0, 0, 22, 24);
    bevel.addColorStop(0, "rgba(255,255,255,0.99)");
    bevel.addColorStop(0.55, "rgba(255,255,255,0.24)");
    bevel.addColorStop(1, "rgba(255,255,255,0)");

    const stroke = ctx.createLinearGradient(0, 0, 28, 28);
    stroke.addColorStop(0, dark ? "rgba(255,255,255,0.94)" : "rgba(51,65,85,0.85)");
    stroke.addColorStop(1, dark ? "rgba(203,213,225,0.65)" : "rgba(15,23,42,0.72)");

    return {
      fill,
      facet,
      rim,
      bevel,
      stroke,
      outerHalo: dark ? "rgba(0,0,0,0.48)" : "rgba(255,255,255,0.92)",
      innerGlint: dark ? "rgba(255,255,255,0.84)" : "rgba(255,255,255,0.98)",
    };
  }

  function renderCursorSprite(shape, theme, pressed, dpr, cursorStyle = "crystal") {
    const c = document.createElement("canvas");
    c.width = Math.round(SPRITE_LOGICAL * dpr);
    c.height = Math.round(SPRITE_LOGICAL * dpr);
    const ctx = c.getContext("2d");
    ctx.scale(dpr, dpr);
    ctx.translate(SPRITE_PAD, SPRITE_PAD);

    const dark = theme === "dark";
    const pal = makePalette(ctx, dark, cursorStyle);
    if (pressed) ctx.filter = "brightness(1.08)";

    // VisionOS 透明玻璃光环焦点造型（arrow/dup 呈现悬浮光环焦点）
    if (cursorStyle === "vision" && (shape === "arrow" || shape === "dup")) {
      const r = pressed ? 6.2 : 7.8;
      const cx = 12;
      const cy = 12;
      ctx.save();
      ctx.shadowColor = dark ? "rgba(0,0,0,0.52)" : "rgba(15,23,42,0.20)";
      ctx.shadowBlur = 5.5;
      ctx.shadowOffsetY = 2;
      const rg = ctx.createRadialGradient(cx - 2, cy - 2, 0.5, cx, cy, r);
      rg.addColorStop(0, pressed ? "rgba(255,255,255,0.88)" : "rgba(255,255,255,0.48)");
      rg.addColorStop(0.55, "rgba(255,255,255,0.16)");
      rg.addColorStop(1, "rgba(255,255,255,0.34)");
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = rg;
      ctx.fill();
      ctx.restore();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.strokeStyle = dark ? "rgba(255,255,255,0.92)" : "rgba(71,85,105,0.72)";
      ctx.lineWidth = 1.45;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx - 1.8, cy - 1.8, r * 0.28, 0, Math.PI * 2);
      ctx.fillStyle = pressed ? "rgba(255,255,255,0.98)" : "rgba(255,255,255,0.72)";
      ctx.fill();
      return c;
    }

    ctx.save();
    ctx.shadowColor = cursorStyle === "sky-glass" ? "rgba(2,132,199,0.32)" : dark ? "rgba(0,0,0,0.52)" : "rgba(15,23,42,0.22)";
    ctx.shadowBlur = dark ? 5.5 : 4.2;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = dark ? 2.4 : 1.8;

    const arrowP = makePath(ARROW_PATH);
    const facetP = makePath(ARROW_FACET);

    if (shape === "arrow") {
      ctx.fillStyle = pal.fill;
      ctx.fill(arrowP);
    } else if (shape === "dup") {
      ctx.save();
      ctx.translate(4.2, 3.8);
      ctx.globalAlpha = 0.72;
      ctx.fillStyle = pal.fill;
      ctx.fill(arrowP);
      ctx.restore();
      ctx.fillStyle = pal.fill;
      ctx.fill(arrowP);
    } else if (shape === "pen" || shape === "pen-add" || shape === "pen-close") {
      ctx.fillStyle = pal.fill;
      ctx.fill(makePath("M17.2 10.6 L20.4 13.8 L13.8 20.4 L10.6 17.2 Z"));
      ctx.fill(makePath("M3.2 3.2 L13.0 6.4 L17.2 10.6 L10.6 17.2 L6.4 13.0 Z"));
    } else if (shape === "cross") {
      ctx.lineCap = "round";
      ctx.strokeStyle = pal.outerHalo;
      ctx.lineWidth = 3.0;
      ctx.beginPath();
      ctx.moveTo(12, 3.5);
      ctx.lineTo(12, 20.5);
      ctx.moveTo(3.5, 12);
      ctx.lineTo(20.5, 12);
      ctx.stroke();
    } else if (shape === "ibeam") {
      const ibP = makePath(
        "M8.6 4.6 H10.5 Q12 4.6 12 6.1 Q12 4.6 13.5 4.6 H15.4 M12 6.1 V17.9 M8.6 19.4 H10.5 Q12 19.4 12 17.9 Q12 19.4 13.5 19.4 H15.4"
      );
      ctx.lineCap = "round";
      ctx.strokeStyle = pal.outerHalo;
      ctx.lineWidth = 3.1;
      ctx.stroke(ibP);
    } else if (shape === "ew" || shape === "ns") {
      ctx.save();
      if (shape === "ns") {
        ctx.translate(12, 12);
        ctx.rotate(Math.PI / 2);
        ctx.translate(-12, -12);
      }
      ctx.fillStyle = pal.fill;
      ctx.fill(makePath("M2.6 12 L7.2 7.6 V10.3 H16.8 V7.6 L21.4 12 L16.8 16.4 V13.7 H7.2 V16.4 Z"));
      ctx.restore();
    }
    ctx.restore();

    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    if (shape === "arrow") {
      ctx.strokeStyle = pal.rim;
      ctx.lineWidth = 1.15;
      ctx.stroke(arrowP);
      ctx.save();
      ctx.globalAlpha = 0.68;
      ctx.fillStyle = pal.facet;
      ctx.fill(facetP);
      ctx.restore();
      ctx.strokeStyle = pal.bevel;
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.moveTo(5.7, 4.0);
      ctx.lineTo(18.2, 9.7);
      ctx.moveTo(5.7, 4.0);
      ctx.lineTo(10.2, 18.0);
      ctx.stroke();
    } else if (shape === "dup") {
      ctx.save();
      ctx.translate(4.2, 3.8);
      ctx.globalAlpha = 0.72;
      ctx.strokeStyle = pal.rim;
      ctx.lineWidth = 1.0;
      ctx.stroke(arrowP);
      ctx.restore();
      ctx.strokeStyle = pal.rim;
      ctx.lineWidth = 1.15;
      ctx.stroke(arrowP);
      ctx.save();
      ctx.globalAlpha = 0.65;
      ctx.fillStyle = pal.facet;
      ctx.fill(facetP);
      ctx.restore();
      ctx.strokeStyle = pal.bevel;
      ctx.lineWidth = 0.95;
      ctx.beginPath();
      ctx.moveTo(5.7, 4.0);
      ctx.lineTo(18.2, 9.7);
      ctx.stroke();
    } else if (shape === "pen" || shape === "pen-add" || shape === "pen-close") {
      const collar = makePath("M17.2 10.6 L20.4 13.8 L13.8 20.4 L10.6 17.2 Z");
      const nib = makePath("M3.2 3.2 L13.0 6.4 L17.2 10.6 L10.6 17.2 L6.4 13.0 Z");
      ctx.strokeStyle = pal.rim;
      ctx.lineWidth = 1.1;
      ctx.stroke(collar);
      ctx.lineWidth = 1.15;
      ctx.stroke(nib);
      ctx.strokeStyle = pal.stroke;
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.moveTo(3.9, 3.9);
      ctx.lineTo(9.0, 9.0);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(10.3, 10.3, 1.75, 0, Math.PI * 2);
      ctx.save();
      ctx.globalAlpha = 0.4;
      ctx.fillStyle = pal.innerGlint;
      ctx.fill();
      ctx.restore();
      ctx.stroke();
      if (shape === "pen-add") {
        ctx.strokeStyle = pal.outerHalo;
        ctx.lineWidth = 2.8;
        ctx.beginPath();
        ctx.moveTo(22.5, 19.2);
        ctx.lineTo(22.5, 25.8);
        ctx.moveTo(19.2, 22.5);
        ctx.lineTo(25.8, 22.5);
        ctx.stroke();
        ctx.strokeStyle = pal.stroke;
        ctx.lineWidth = 1.2;
        ctx.stroke();
      } else if (shape === "pen-close") {
        ctx.beginPath();
        ctx.arc(22.5, 22.5, 2.7, 0, Math.PI * 2);
        ctx.strokeStyle = pal.outerHalo;
        ctx.lineWidth = 2.6;
        ctx.stroke();
        ctx.fillStyle = pal.fill;
        ctx.fill();
        ctx.strokeStyle = pal.stroke;
        ctx.lineWidth = 1.15;
        ctx.stroke();
      }
    } else if (shape === "cross") {
      ctx.strokeStyle = pal.stroke;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(12, 3.5);
      ctx.lineTo(12, 20.5);
      ctx.moveTo(3.5, 12);
      ctx.lineTo(20.5, 12);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(12, 12, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = pal.fill;
      ctx.fill();
      ctx.strokeStyle = pal.rim;
      ctx.lineWidth = 0.95;
      ctx.stroke();
    } else if (shape === "ibeam") {
      const ibP = makePath(
        "M8.6 4.6 H10.5 Q12 4.6 12 6.1 Q12 4.6 13.5 4.6 H15.4 M12 6.1 V17.9 M8.6 19.4 H10.5 Q12 19.4 12 17.9 Q12 19.4 13.5 19.4 H15.4"
      );
      ctx.strokeStyle = pal.stroke;
      ctx.lineWidth = 1.3;
      ctx.stroke(ibP);
    } else if (shape === "ew" || shape === "ns") {
      ctx.save();
      if (shape === "ns") {
        ctx.translate(12, 12);
        ctx.rotate(Math.PI / 2);
        ctx.translate(-12, -12);
      }
      ctx.strokeStyle = pal.rim;
      ctx.lineWidth = 1.15;
      ctx.stroke(makePath("M2.6 12 L7.2 7.6 V10.3 H16.8 V7.6 L21.4 12 L16.8 16.4 V13.7 H7.2 V16.4 Z"));
      ctx.restore();
    }
    return c;
  }

  function createCursorAtlas(dpr = 1, cursorStyle = "crystal", customSvg = "") {
    const styleKey = CURSOR_STYLES.includes(cursorStyle) ? cursorStyle : "crystal";
    const scale = Math.max(1, Math.min(2, dpr || 1));
    const byTheme = {
      light: [new Array(SHAPES.length), new Array(SHAPES.length)],
      dark: [new Array(SHAPES.length), new Array(SHAPES.length)],
    };
    const byName = new Map();
    const byColor = styleKey === "rainbow"
      ? RAINBOW_COLORS.map((hex) => [0, 1].map((pr) => SHAPES.map((sh) => renderCursorSprite(sh, "light", pr === 1, scale, `rainbow:${hex}`))))
      : null;
    if (!byColor) {
      for (const theme of ["light", "dark"]) {
        for (const pressed of [0, 1]) {
          for (let i = 0; i < SHAPES.length; i++) {
            const sprite = renderCursorSprite(SHAPES[i], theme, pressed === 1, scale, styleKey === "custom" ? "crystal" : styleKey);
            byTheme[theme][pressed][i] = sprite;
            byName.set(`${SHAPES[i]}:${theme}:${pressed}`, sprite);
          }
        }
      }
    }
    // 若加载了标准 W3C SVG 自定义光标，异步光栅化后无缝替换 arrow/dup 精灵（零阻塞）
    const cleanSvg = styleKey === "custom" ? sanitizeSvgMarkup(customSvg) : "";
    if (cleanSvg && typeof Image !== "undefined") {
      try {
        const img = new Image();
        const url = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(cleanSvg);
        img.onload = () => {
          for (const theme of ["light", "dark"]) {
            for (const pressed of [0, 1]) {
              for (const idx of [0, 1]) {
                const c = document.createElement("canvas");
                c.width = Math.round(SPRITE_LOGICAL * scale);
                c.height = Math.round(SPRITE_LOGICAL * scale);
                const g = c.getContext("2d");
                g.scale(scale, scale);
                g.translate(SPRITE_PAD, SPRITE_PAD);
                g.shadowColor = theme === "dark" ? "rgba(0,0,0,0.48)" : "rgba(15,23,42,0.22)";
                g.shadowBlur = 4.5;
                g.shadowOffsetY = 2;
                if (pressed) g.filter = "brightness(1.12)";
                g.drawImage(img, 0, 0, 28, 28);
                byTheme[theme][pressed][idx] = c;
                byName.set(`${SHAPES[idx]}:${theme}:${pressed}`, c);
              }
            }
          }
        };
        img.src = url;
      } catch (_) {}
    }
    return {
      dpr: scale,
      cursorStyle: styleKey,
      customSvg: cleanSvg,
      pad: SPRITE_PAD,
      size: SPRITE_LOGICAL,
      get(shape, theme, pressed, colorIdx = 0) {
        if (byColor) {
          const si = SHAPES.indexOf(shape);
          const ci = Math.abs(colorIdx | 0) % byColor.length;
          return byColor[ci][pressed ? 1 : 0][si >= 0 ? si : 0] || byColor[ci][0][0];
        }
        return byName.get(`${shape}:${theme === "dark" ? "dark" : "light"}:${pressed ? 1 : 0}`) || byName.get(`arrow:${theme === "dark" ? "dark" : "light"}:0`);
      },
      getById(id, theme, pressed, colorIdx = 0) {
        if (byColor) {
          const ci = Math.abs(colorIdx | 0) % byColor.length;
          return byColor[ci][pressed ? 1 : 0][id] || byColor[ci][0][0];
        }
        const t = theme === "dark" ? "dark" : "light";
        return byTheme[t][pressed ? 1 : 0][id] || byTheme[t][0][0];
      },
    };
  }

  function resolveCustomSvg(cfg) {
    if (!cfg || cfg.cursorStyle !== "custom") return "";
    if (Array.isArray(cfg.savedSkins) && cfg.savedSkins.length) {
      const hit = cfg.activeSkinId ? cfg.savedSkins.find((s) => s.id === cfg.activeSkinId) : cfg.savedSkins[0];
      if (hit && hit.svg) return hit.svg;
    }
    if (cfg.customPackJson) {
      const parsed = parseCustomPack(cfg.customPackJson);
      if (parsed && parsed.cursor && parsed.cursor.svg) return parsed.cursor.svg;
    }
    return "";
  }

  window.__swarmLiquidGlass = Object.freeze({
    DEFAULT_CONFIG,
    DENSITY_PROFILES,
    CURSOR_STYLES,
    SOUND_PACKS,
    PRESETS,
    SHAPES,
    SAMPLE_PACK_JSON,
    sanitizeConfig,
    parseCustomPack,
    normalizePackName,
    resolveCustomSvg,
    sanitizeSvgMarkup,
    createDefsMarkup,
    pickBoxFilterId,
    createCursorAtlas,
  });
})();
