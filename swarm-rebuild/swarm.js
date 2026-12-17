/*
 * Swarm Rebuild
 *
 * Snapshots the current page into a blueprint (boxes, text blocks, media,
 * borders, repeated components), blanks the page, then lets a swarm of
 * multiplayer cursors rebuild it on a canvas: crosshair-drawn rects, typed
 * text, pen-tool lines, ruler guides with snapping, alt-drag duplicates.
 *
 * Injected by background.js; injecting again toggles it off.
 */
(() => {
  "use strict";

  const KEY = "__swarmRebuild";
  if (window[KEY]) {
    window[KEY].toggle();
    return;
  }

  // ---------------------------------------------------------------- constants

  const LG = window.__swarmLiquidGlass || null;
  const WASM = window.__swarmWasm || null;
  const DEG_TO_RAD = Math.PI / 180;
  const NAMES = [
    "Ada", "Linus", "Grace", "Alan", "Margaret", "Ken", "Barbara", "Dennis",
    "Radia", "Guido", "Frances", "Bjarne", "Hedy", "Tim", "Katherine", "Edsger",
    "Joan", "Donald", "Sophie", "Niklaus", "Anita", "Brian", "Mary", "Rob",
    "Ida", "Yukihiro", "Shafi", "Leslie", "Jean", "Vint", "Lynn", "Bram",
  ];
  const RULER = 22;
  const DEFAULT_DENSITY = { min: 4, max: 24, flock: 20, intro: 14 };
  // 导入名显示策略：全角2/半角1 计宽；≤8 原字号，9–16 中字号，>16 截到16宽+…（title 放全名）
  const PACK_LABEL_MAX_W = 16;
  function packNameLabel(name) {
    const s = String(name || "").replace(/\s+/g, " ").trim() || "未命名";
    const cps = Array.from(s);
    let out = "", w = 0;
    for (const ch of cps) {
      const cw = ch.codePointAt(0) > 0x2e7f ? 2 : 1;
      if (w + cw > PACK_LABEL_MAX_W) break;
      out += ch; w += cw;
    }
    const clipped = out !== s;
    return { text: clipped ? out + "…" : s, cls: clipped ? "hm-nm-l" : (w <= 8 ? "hm-nm-s" : "hm-nm-m") };
  }

  function getDensity(cfg) {
    const k = cfg && cfg.swarmDensity;
    let d = DEFAULT_DENSITY;
    if (LG && LG.DENSITY_PROFILES && k in LG.DENSITY_PROFILES) d = LG.DENSITY_PROFILES[k];
    else if (k === "dense") d = { min: 8, max: 48, flock: 28, intro: 20 };
    else if (k === "mega") d = { min: 12, max: 72, flock: 36, intro: 26 };
    else if (k === "ultra") d = { min: 16, max: 120, flock: 36, intro: 32 };
    const hasCustomMin = cfg && typeof cfg.cursorMin === "number" && !Number.isNaN(cfg.cursorMin);
    const hasCustomMax = cfg && typeof cfg.cursorMax === "number" && !Number.isNaN(cfg.cursorMax);
    let min = clamp(Math.round(hasCustomMin ? cfg.cursorMin : d.min), 1, 120);
    let max = clamp(Math.round(hasCustomMax ? cfg.cursorMax : d.max), min, 120);
    if (k === "standard" && min === 4 && max === 32) { min = d.min; max = d.max; }
    const userCustomizedBounds = (hasCustomMin && min !== 4) || (hasCustomMax && max !== 24);
    if (!userCustomizedBounds && typeof window !== "undefined" && window.innerWidth > 0 && window.innerWidth < 600) {
      min = Math.min(min, 4);
      max = Math.max(min, Math.min(max, 18));
    }
    const flock = Math.min(max, Math.max(min, 36));
    const intro = clamp(Math.round(min + (max - min) * 0.25), min, Math.min(max, 32));
    return { min, max, flock, intro };
  }
  const MAX_ITEMS = 4000;
  const MAX_WORLD_H = 40000;
  const SVGNS = "http://www.w3.org/2000/svg";

  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  let activeDirty = null;
  const bump = (it) => {
    it.v++;
    if (activeDirty) {
      activeDirty.add(it);
      if (it._twins) for (let i = 0; i < it._twins.length; i++) activeDirty.add(it._twins[i]);
    }
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const f1 = (n) => Math.round(n * 10) / 10;

  let _colorCtx = null;
  function parseCssColor(c) {
    if (!c || c === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
    try {
      if (!_colorCtx) {
        const cv = document.createElement("canvas");
        cv.width = 1;
        cv.height = 1;
        _colorCtx = cv.getContext("2d", { willReadFrequently: true });
      }
      _colorCtx.clearRect(0, 0, 1, 1);
      _colorCtx.fillStyle = "rgba(0,0,0,0)";
      _colorCtx.fillStyle = c;
      _colorCtx.fillRect(0, 0, 1, 1);
      const d = _colorCtx.getImageData(0, 0, 1, 1).data;
      return { r: d[0], g: d[1], b: d[2], a: d[3] / 255 };
    } catch (_) {
      return { r: 255, g: 255, b: 255, a: 1 };
    }
  }

  function alphaOf(c) {
    if (!c || c === "transparent") return 0;
    const slash = c.match(/\/\s*([\d.]+%?)\s*\)/);
    if (slash) return slash[1].endsWith("%") ? parseFloat(slash[1]) / 100 : parseFloat(slash[1]);
    if (c.startsWith("rgba(")) {
      const p = c.slice(5, -1).split(",");
      return p.length >= 4 ? parseFloat(p[3]) : 1;
    }
    if (c.startsWith("rgb(")) return 1;
    return parseCssColor(c).a;
  }

  let _ttPolicy = undefined;
  function safeHTML(html) {
    if (_ttPolicy === undefined) {
      _ttPolicy = null;
      try {
        if (window.trustedTypes && typeof window.trustedTypes.createPolicy === "function") {
          _ttPolicy = window.trustedTypes.createPolicy("swarm-rebuild-ui", { createHTML: (s) => s });
        }
      } catch (_) {}
    }
    return _ttPolicy ? _ttPolicy.createHTML(html) : html;
  }

  function setMarkup(el, html) {
    if (!el) return;
    try {
      el.innerHTML = safeHTML(html);
      return;
    } catch (_) {}
    try {
      const isSvg = el instanceof SVGElement;
      const doc = new DOMParser().parseFromString(
        isSvg ? `<svg xmlns="${SVGNS}">${html}</svg>` : html,
        isSvg ? "image/svg+xml" : "text/html"
      );
      el.textContent = "";
      const src = isSvg ? doc.documentElement : doc.body;
      if (src) {
        const frag = document.createDocumentFragment();
        while (src.firstChild) frag.appendChild(document.importNode(src.firstChild, true));
        el.appendChild(frag);
      }
    } catch (_) {}
  }

  function intersect(a, b) {
    if (!a || !b) return null;
    const l = Math.max(a.l, b.l);
    const t = Math.max(a.t, b.t);
    const r = Math.min(a.r, b.r);
    const bt = Math.min(a.b, b.b);
    return r > l && bt > t ? { l, t, r, b: bt } : null;
  }

  const ltrb = (r) => ({ l: r.left, t: r.top, r: r.right, b: r.bottom });

  // ----------------------------------------------------------- cursor shapes

  const HOT = {
    arrow: [5, 3.5],
    dup: [5, 3.5],
    pen: [3, 3],
    "pen-add": [3, 3],
    "pen-close": [3, 3],
    cross: [12, 12],
    ibeam: [12, 12],
    ew: [12, 12],
    ns: [12, 12],
  };

  const IMG_ICON =
    '<svg class="ph" viewBox="0 0 24 24" fill="none" stroke="#8A8A8A" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="M4 18 L10 13 L14 16 L17 13.5 L21 17"/></svg>';

  // ------------------------------------------------------------------ capture

  const SKIP = new Set([
    "script", "style", "noscript", "template", "head", "meta", "link", "title",
    "base", "datalist", "area", "map", "source", "track", "param", "swarm-rebuild",
  ]);
  const DROP_IN_CLONE = new Set(["script", "style", "noscript", "template", "iframe", "object", "embed", "link", "meta"]);
  const REPLACED = new Set(["img", "svg", "video", "canvas", "iframe", "embed", "object", "picture"]);
  const FORMS = new Set(["input", "textarea", "select"]);
  const ATOMIC = new Set(["img", "svg", "video", "canvas", "input", "select", "textarea", "iframe", "picture", "button"]);

  const TEXT_PROPS = [
    "color", "font-family", "font-size", "font-weight", "font-style", "font-variant",
    "font-stretch", "font-feature-settings", "font-variation-settings", "font-kerning",
    "font-optical-sizing", "line-height", "letter-spacing", "word-spacing",
    "text-transform", "text-align", "text-indent", "text-decoration-line",
    "text-decoration-color", "text-decoration-style", "text-decoration-thickness",
    "text-underline-offset", "text-shadow", "white-space", "white-space-collapse",
    "text-wrap-mode", "text-wrap-style", "direction", "overflow-wrap", "word-break",
    "hyphens", "tab-size", "-webkit-text-fill-color", "-webkit-text-stroke-width",
    "-webkit-text-stroke-color", "text-rendering", "-webkit-font-smoothing",
    "list-style-type", "list-style-position", "list-style-image", "writing-mode",
  ];
  const BOX_PROPS = [
    "display", "box-sizing", "width", "height", "min-width", "min-height", "max-width",
    "max-height", "padding-top", "padding-right", "padding-bottom", "padding-left",
    "margin-top", "margin-right", "margin-bottom", "margin-left", "border-top-width",
    "border-right-width", "border-bottom-width", "border-left-width", "border-top-style",
    "border-right-style", "border-bottom-style", "border-left-style", "border-top-color",
    "border-right-color", "border-bottom-color", "border-left-color",
    "border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius",
    "border-bottom-left-radius", "background-color", "background-image",
    "background-size", "background-position", "background-repeat", "background-clip",
    "-webkit-background-clip", "box-shadow", "opacity", "vertical-align", "position",
    "top", "right", "bottom", "left", "flex-direction", "flex-wrap", "align-items",
    "justify-content", "gap", "flex-grow", "flex-shrink", "flex-basis", "align-self",
    "object-fit", "object-position", "overflow-x", "overflow-y", "text-overflow",
    "-webkit-line-clamp", "-webkit-box-orient", "visibility", "transform", "filter",
    "float", "fill", "stroke", "clip-path", "mix-blend-mode",
    "-webkit-mask-image", "-webkit-mask-size", "-webkit-mask-position", "-webkit-mask-repeat",
  ];
  const ELEM_PROPS = [...TEXT_PROPS, ...BOX_PROPS];
  const SVG_PROPS = [
    "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin",
    "stroke-dasharray", "stroke-dashoffset", "stroke-miterlimit", "fill-opacity",
    "stroke-opacity", "fill-rule", "clip-rule", "opacity", "color", "stop-color",
    "stop-opacity", "display", "visibility", "font-family", "font-size", "font-weight",
    "text-anchor", "dominant-baseline", "letter-spacing", "mix-blend-mode", "filter",
  ];
  const SVG_OUTER_PROPS = [
    "margin-top", "margin-right", "margin-bottom", "margin-left", "vertical-align", "display",
    "position", "top", "right", "bottom", "left", "transform", "transform-origin",
    "flex-shrink", "flex-grow", "align-self", "order", "overflow",
  ];
  const RECT_PROPS = [
    "background-color", "background-image", "background-size", "background-position",
    "background-repeat", "background-origin", "background-clip", "border-top-width",
    "border-right-width", "border-bottom-width", "border-left-width", "border-top-style",
    "border-right-style", "border-bottom-style", "border-left-style", "border-top-color",
    "border-right-color", "border-bottom-color", "border-left-color",
    "border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius",
    "border-bottom-left-radius", "box-shadow", "backdrop-filter", "filter", "clip-path",
    "-webkit-mask-image", "-webkit-mask-size", "-webkit-mask-position", "-webkit-mask-repeat",
  ];

  function styleString(cs, props) {
    let s = "";
    for (const p of props) {
      const v = cs.getPropertyValue(p);
      if (v !== "") s += `${p}:${v};`;
    }
    return s;
  }

  const lhPx = (cs) => {
    const v = parseFloat(cs.lineHeight);
    return isNaN(v) ? (parseFloat(cs.fontSize) || 16) * 1.2 : v;
  };

  function kidsOf(el) {
    if (el.shadowRoot) return [...el.shadowRoot.childNodes];
    if (el.localName === "slot") {
      const a = el.assignedNodes({ flatten: true });
      return a.length ? a : [...el.childNodes];
    }
    return [...el.childNodes];
  }

  // Copy one element's computed style onto its clone, fix up media sources.
  // ::before / ::after become real spans so icons, chevrons and separators survive.
  function pseudoClone(src, which) {
    const ps = getComputedStyle(src, which);
    const c = ps.content;
    if (!c || c === "none" || c === "normal" || ps.display === "none") return null;
    const sp = document.createElement("span");
    const str = c.match(/^"((?:[^"\\]|\\.)*)"/);
    if (str) sp.textContent = str[1].replace(/\\(.)/g, "$1");
    else if (/^url\(/.test(c)) {
      const u = c.match(/^url\(\s*["']?([^"')]+)["']?\s*\)/);
      if (u) {
        const im = document.createElement("img");
        im.src = u[1];
        im.setAttribute("style", "display:inline-block;vertical-align:middle;");
        sp.appendChild(im);
      }
    }
    sp.setAttribute("style", styleString(ps, ELEM_PROPS));
    return sp;
  }

  function addPseudos(src, dst) {
    const b = pseudoClone(src, "::before");
    if (b) dst.insertBefore(b, dst.firstChild);
    const a = pseudoClone(src, "::after");
    if (a) dst.appendChild(a);
  }

  function prepClone(src, dst) {
    const tag = src.localName;
    if (DROP_IN_CLONE.has(tag)) {
      dst.remove();
      return null;
    }
    const cs = getComputedStyle(src);
    if (cs.display === "none") {
      dst.remove();
      return null;
    }
    const isSvg = src instanceof SVGElement;
    let st = styleString(cs, isSvg ? SVG_PROPS : ELEM_PROPS);
    if (isSvg && tag === "svg" && !src.ownerSVGElement) {
      dst.setAttribute("width", src.clientWidth || src.getBoundingClientRect().width);
      dst.setAttribute("height", src.clientHeight || src.getBoundingClientRect().height);
      st += styleString(cs, SVG_OUTER_PROPS);
    }
    dst.setAttribute("style", st);
    for (const a of [...dst.attributes]) {
      const n = a.name;
      if (n.startsWith("on") || n === "contenteditable" || n === "tabindex" || n === "autofocus" || n === "srcset" || n === "sizes" || n === "loading")
        dst.removeAttribute(n);
    }
    if (tag === "img") {
      dst.setAttribute("src", imgSrc(src));
      dst.setAttribute("decoding", "async");
    }
    if (tag === "svg") fixSvgRefs(src, dst);
    // Clones live in the page's document: custom elements would be upgraded by the
    // site's own JS (and often wipe their content), media would play. Swap in inert stand-ins.
    if (tag === "audio") {
      dst.remove();
      return null;
    }
    if (tag === "video" || tag === "canvas" || (!isSvg && tag.includes("-"))) {
      let rep;
      const vurl = tag === "video" ? videoUrl(src) : null;
      if (vurl) {
        rep = document.createElement("video");
        for (const [k, v] of [["src", vurl], ["muted", ""], ["playsinline", ""], ["preload", "auto"]]) rep.setAttribute(k, v);
        if (!src.paused || src.autoplay) rep.setAttribute("autoplay", "");
        if (src.loop || src.autoplay || !src.paused) rep.setAttribute("loop", "");
        if (src.poster) rep.setAttribute("poster", src.poster);
      } else if (tag === "video" || tag === "canvas") {
        let url = tag === "video" ? src.poster : canvasPixels(src);
        rep = document.createElement(url ? "img" : "span");
        if (url) rep.setAttribute("src", url);
        else st += "background:#1b1b1f;";
      } else {
        rep = document.createElement("span");
        while (dst.firstChild) rep.appendChild(dst.firstChild);
      }
      rep.setAttribute("style", st);
      if (dst.parentNode) dst.replaceWith(rep);
      dst = rep;
    }
    if (!isSvg && !REPLACED.has(tag) && !FORMS.has(tag) && tag !== "img") addPseudos(src, dst);
    return dst;
  }

  // Clones are made in a document without a custom-element registry so the
  // site's component code never runs on them.
  let inertDoc = null;
  const inert = () => inertDoc || (inertDoc = document.implementation.createHTMLDocument(""));

  function cloneStyled(src) {
    const dst = inert().importNode(src, true);
    const a = [...src.querySelectorAll("*")];
    const b = [...dst.querySelectorAll("*")];
    const root = prepClone(src, dst) || document.createElement("span");
    for (let i = 0; i < a.length && i < b.length; i++) prepClone(a[i], b[i]);
    return root;
  }

  function cloneDescendantsStyled(src, dst) {
    const a = src.querySelectorAll("*");
    const b = dst.querySelectorAll("*");
    for (let i = 0; i < a.length && i < b.length; i++) prepClone(a[i], b[i]);
  }

  function imgSrc(img) {
    let s = img.currentSrc || img.src || "";
    const lazy = img.getAttribute("data-src") || img.getAttribute("data-lazy-src") || img.getAttribute("data-original");
    if (lazy && (!s || s.startsWith("data:") || !img.complete || !img.naturalWidth)) {
      try {
        s = new URL(lazy, location.href).href;
      } catch (_) {}
    }
    return s;
  }

  // Shadow trees can't see document-level <symbol>/<linearGradient> ids, so
  // inline anything the clone references.
  function fixSvgRefs(src, dst) {
    for (const u of dst.querySelectorAll("use")) {
      const href = u.getAttribute("href") || u.getAttribute("xlink:href");
      if (!href || href[0] !== "#") continue;
      const ref = document.getElementById(href.slice(1));
      if (!ref) continue;
      const isSym = ref.localName === "symbol";
      const g = document.createElementNS(SVGNS, isSym ? "svg" : "g");
      if (isSym) {
        for (const at of ["viewBox", "preserveAspectRatio"]) if (ref.getAttribute(at)) g.setAttribute(at, ref.getAttribute(at));
        g.setAttribute("width", u.getAttribute("width") || "100%");
        g.setAttribute("height", u.getAttribute("height") || "100%");
        g.setAttribute("x", u.getAttribute("x") || 0);
        g.setAttribute("y", u.getAttribute("y") || 0);
        g.setAttribute("overflow", "visible");
      } else if (u.getAttribute("x") || u.getAttribute("y")) {
        g.setAttribute("transform", `translate(${u.getAttribute("x") || 0} ${u.getAttribute("y") || 0})`);
      }
      const us = u.getAttribute("style");
      if (us) g.setAttribute("style", us);
      for (const ch of ref.childNodes) {
        if (ch.nodeType !== 1) {
          g.appendChild(ch.cloneNode(true));
          continue;
        }
        g.appendChild(cloneStyled(ch));
      }
      u.replaceWith(g);
    }
    const html = dst.outerHTML;
    const ids = new Set();
    html.replace(/url\(\s*["']?#([^"')\s]+)["']?\s*\)/g, (_, id) => ids.add(id));
    if (!ids.size) return;
    let defs = null;
    for (const id of ids) {
      if (dst.querySelector(`[id="${CSS.escape(id)}"]`)) continue;
      const ref = document.getElementById(id);
      if (!ref) continue;
      if (!defs) {
        defs = document.createElementNS(SVGNS, "defs");
        dst.insertBefore(defs, dst.firstChild);
      }
      defs.appendChild(ref.cloneNode(true));
    }
  }

  // 直接返回离屏 <canvas> 截图（zero data: URI），100% 免疫 Cloudflare 等严苛 img-src CSP
  function cropShot(shot, r) {
    if (!shot || !shot.valid) return null;
    if (r.height > innerHeight * 3 || r.width > innerWidth * 2) return null;
    const vis = intersect(ltrb(r), { l: 0, t: 0, r: innerWidth, b: innerHeight });
    if (!vis) return null;
    const k = shot.scale;
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(r.width * k));
    c.height = Math.max(1, Math.round(r.height * k));
    const w = (vis.r - vis.l) * k;
    const h = (vis.b - vis.t) * k;
    c.getContext("2d").drawImage(shot.img, vis.l * k, vis.t * k, w, h, (vis.l - r.left) * k, (vis.t - r.top) * k, w, h);
    c.setAttribute("style", "display:block;width:100%;height:100%;");
    return c;
  }

  function videoUrl(el) {
    const cands = [el.currentSrc, el.getAttribute("src"), el.getAttribute("data-src")];
    for (const s of el.querySelectorAll("source")) cands.push(s.getAttribute("src"), s.getAttribute("data-src"));
    for (const c of cands) {
      if (!c || /^(blob|mediasource):/i.test(c)) continue;
      try {
        return new URL(c, location.href).href;
      } catch (_) {}
    }
    return null;
  }

  function canvasPixels(el) {
    try {
      const probe = document.createElement("canvas");
      probe.width = probe.height = 12;
      const g = probe.getContext("2d");
      g.drawImage(el, 0, 0, 12, 12);
      const d = g.getImageData(0, 0, 12, 12).data;
      let a = 0;
      for (let i = 3; i < d.length; i += 4) a += d[i];
      if (a <= 0) return null;
      const out = document.createElement("canvas");
      out.width = Math.max(1, Math.min(2048, el.width || 300));
      out.height = Math.max(1, Math.min(2048, el.height || 150));
      out.getContext("2d").drawImage(el, 0, 0, out.width, out.height);
      out.setAttribute("style", "display:block;width:100%;height:100%;");
      return out;
    } catch (_) {
      return null;
    }
  }

  function boxyStyle(st) {
    if (alphaOf(st.backgroundColor) > 0.02) return true;
    if (st.backgroundImage && st.backgroundImage !== "none") return true;
    if (st.boxShadow && st.boxShadow !== "none") return true;
    for (const s of ["Top", "Right", "Bottom", "Left"]) {
      if (parseFloat(st["border" + s + "Width"]) > 0 && st["border" + s + "Style"] !== "none" && alphaOf(st["border" + s + "Color"]) > 0.02) return true;
    }
    return false;
  }

  function sameColor(a, b) {
    return (a || "").replace(/\s/g, "") === (b || "").replace(/\s/g, "");
  }

  function pageBackground() {
    const h = document.documentElement;
    const b = document.body;
    const hs = getComputedStyle(h);
    const bs = b ? getComputedStyle(b) : null;
    const pick = (cs) => ({
      color: cs.backgroundColor,
      image: cs.backgroundImage,
      size: cs.backgroundSize,
      position: cs.backgroundPosition,
      repeat: cs.backgroundRepeat,
    });
    if (alphaOf(hs.backgroundColor) > 0.01 || hs.backgroundImage !== "none") return { ...pick(hs), from: h };
    if (bs && (alphaOf(bs.backgroundColor) > 0.01 || bs.backgroundImage !== "none")) return { ...pick(bs), from: b };
    if (b) {
      for (const ch of b.children) {
        const r = ch.getBoundingClientRect();
        if (r.width >= innerWidth * 0.8 && r.height >= innerHeight * 0.8) {
          const cs = getComputedStyle(ch);
          if (alphaOf(cs.backgroundColor) > 0.08 || cs.backgroundImage !== "none") return { ...pick(cs), from: ch };
        }
      }
    }
    const dark = /dark/.test(hs.colorScheme) && matchMedia("(prefers-color-scheme: dark)").matches;
    return { color: dark ? "rgb(18, 18, 18)" : "rgb(255, 255, 255)", image: "none", from: null };
  }

  /**
   * Walk the live DOM and produce a blueprint the swarm can rebuild.
   * Items live in "world" coords (scroller content space) or, for fixed UI,
   * in screen coords on an "over"/"under" layer.
   */
  function captureModel(env, shot) {
    const { ox, oy, sx, sy, vw, vh } = env.geom();
    const docW = Math.max(env.scrollWidth(), vw);
    const docH = Math.min(Math.max(env.scrollHeight(), vh), MAX_WORLD_H);
    const items = [];
    const roots = [];
    let order = 0;
    const csCache = new Map();
    const css = (el) => {
      let c = csCache.get(el);
      if (!c) {
        c = getComputedStyle(el);
        csCache.set(el, c);
      }
      return c;
    };
    const inlineCache = new Map();
    const fullClip = { l: -1e9, t: -1e9, r: 1e9, b: 1e9 };
    const viewClip = { l: 0, t: 0, r: innerWidth, b: innerHeight };
    const pageBg = env.pageBg;
    const floats = [];
    const bars = [];
    let portKey = null;
    const html = document.documentElement;
    const body = document.body;

    const conv = (r, layer) =>
      layer === "world"
        ? { x: r.left - ox + sx, y: r.top - oy + sy, w: r.width, h: r.height }
        : { x: r.left, y: r.top, w: r.width, h: r.height };
    const convClip = (c, layer) =>
      layer === "world" ? { l: c.l - ox + sx, t: c.t - oy + sy, r: c.r - ox + sx, b: c.b - oy + sy } : { ...c };
    const clipFor = (r, clip, layer) => {
      if (r.left >= clip.l - 0.5 && r.top >= clip.t - 0.5 && r.right <= clip.r + 0.5 && r.bottom <= clip.b + 0.5) return null;
      return convClip(clip, layer);
    };
    const inDoc = (b, layer) =>
      layer === "world"
        ? b.x + b.w > 0 && b.x < docW && b.y + b.h > 0 && b.y < docH
        : b.x + b.w > 0 && b.x < innerWidth && b.y + b.h > 0 && b.y < innerHeight;

    function add(it) {
      it.id = items.length;
      it.v = 1;
      it.rv = 0;
      it.vis = false;
      it.dx = 0;
      it.dy = 0;
      it.scale = 1;
      it.mode = "own";
      items.push(it);
      return it;
    }

    function allInline(el) {
      let v = inlineCache.get(el);
      if (v !== undefined) return v;
      v = !el.shadowRoot;
      if (v)
        for (const c of el.children) {
          const tag = c.localName;
          if (SKIP.has(tag) || tag === "br" || tag === "wbr") continue;
          if (c instanceof SVGElement) continue;
          const d = css(c).display;
          if (d === "none") continue;
          if (d === "inline") {
            if (!allInline(c)) {
              v = false;
              break;
            }
          } else if (!d.startsWith("inline")) {
            v = false;
            break;
          }
        }
      inlineCache.set(el, v);
      return v;
    }

    function rootStyle(cs, isRun) {
      let s = styleString(cs, TEXT_PROPS);
      if (isRun) return s + "display:block;padding:0;margin:0;box-sizing:border-box;width:100%;height:100%;position:relative;";
      const pad = (side) =>
        (parseFloat(cs.getPropertyValue(`padding-${side}`)) || 0) + (parseFloat(cs.getPropertyValue(`border-${side}-width`)) || 0);
      let d = cs.display;
      if (/flex/.test(d)) {
        d = "flex";
        s += styleString(cs, ["flex-direction", "flex-wrap", "align-items", "justify-content", "align-content", "row-gap", "column-gap"]);
      } else if (/grid/.test(d)) {
        d = "grid";
        s += styleString(cs, [
          "grid-template-columns", "grid-template-rows", "grid-auto-flow", "grid-auto-columns",
          "grid-auto-rows", "align-items", "justify-items", "justify-content", "align-content",
          "row-gap", "column-gap",
        ]);
      } else if (d === "list-item" || d === "-webkit-box") {
        // keep
      } else d = "block";
      s += `display:${d};padding:${pad("top")}px ${pad("right")}px ${pad("bottom")}px ${pad("left")}px;`;
      if (cs.overflowX !== "visible" || cs.overflowY !== "visible" || cs.textOverflow === "ellipsis" || (cs.webkitLineClamp && cs.webkitLineClamp !== "none")) {
        s += styleString(cs, ["overflow-x", "overflow-y", "text-overflow", "-webkit-line-clamp", "-webkit-box-orient"]);
      }
      return s + "margin:0;box-sizing:border-box;width:100%;height:100%;position:relative;";
    }

    function textItem(base, root, tb, cs, layer, extra) {
      const fs = parseFloat(cs.fontSize) || 16;
      const text = root.textContent.replace(/\s+/g, " ").trim();
      return add({
        kind: "text",
        ...base,
        tb,
        full: root,
        fs,
        lh: lhPx(cs),
        align: cs.textAlign,
        text,
        sig: text,
        ...extra,
      });
    }

    function emitLeaf(el, cs, r, ctx, key) {
      const root = document.createElement("div");
      root.setAttribute("style", rootStyle(cs, false));
      const clone = inert().importNode(el, true);
      cloneDescendantsStyled(el, clone);
      while (clone.firstChild) root.appendChild(clone.firstChild);
      addPseudos(el, root);
      const rg = document.createRange();
      rg.selectNodeContents(el);
      const tr = rg.getBoundingClientRect();
      // table cells center their content vertically; reproduce the offset
      if (cs.display === "table-cell" && tr.height) root.style.paddingTop = Math.max(0, tr.top - r.top) + "px";
      // floats outside the leaf (figures, infoboxes) shape its line boxes: add invisible shims
      if (/^(block|list-item)$/.test(root.style.display)) {
        const n = (p) => parseFloat(cs.getPropertyValue(p)) || 0;
        const cl = r.left + n("border-left-width") + n("padding-left");
        const ct = r.top + n("border-top-width") + n("padding-top");
        const cr = r.right - n("border-right-width") - n("padding-right");
        for (const f of floats) {
          if (f.b <= r.top + 1 || f.t >= r.bottom - 1 || f.r <= r.left + 1 || f.l >= r.right - 1) continue;
          if (f.el.contains(el)) continue;
          const shim = document.createElement("div");
          const top = Math.max(0, f.t - ct);
          const w = f.side === "left" ? f.r - cl : cr - f.l;
          if (w <= 0) continue;
          shim.setAttribute("style", `float:${f.side};clear:${f.side};width:${w}px;height:${Math.max(0, f.b - Math.max(f.t, ct))}px;margin-top:${top}px;`);
          root.insertBefore(shim, root.firstChild);
        }
      }
      const box = conv(r, ctx.layer);
      box.w += 2;
      const tb = tr.width > 0 && tr.height > 0 ? conv(tr, ctx.layer) : { ...box };
      tb.w += 2;
      tb.x = clamp(tb.x, box.x - 4, box.x + box.w);
      tb.y = clamp(tb.y, box.y - 4, box.y + box.h);
      const metaFont = (cs.fontFamily || "").split(",")[0].replace(/["']/g, "").trim().slice(0, 22);
      textItem(
        { ...box, layer: ctx.layer, key, op: ctx.op, clip: clipFor(r, ctx.clip, ctx.layer), parentBox: ctx.boxItem, blend: cs.mixBlendMode !== "normal" ? cs.mixBlendMode : ctx.blend || "", meta: { tag: el.localName, w: Math.round(tb.w), h: Math.round(tb.h), font: metaFont, fs: Math.round(parseFloat(cs.fontSize) || 14) } },
        root,
        tb,
        cs,
        ctx.layer,
      );
    }

    function emitRun(el, cs, run, ctx) {
      const rg = document.createRange();
      rg.setStartBefore(run[0]);
      rg.setEndAfter(run[run.length - 1]);
      const r = rg.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return;
      if (!intersect(ltrb(r), ctx.clip)) return;
      const root = document.createElement("div");
      root.setAttribute("style", rootStyle(cs, true));
      const single = r.height < lhPx(cs) * 1.6;
      if (single) root.style.whiteSpace = "nowrap";
      for (const n of run) {
        if (n.nodeType === 3) root.appendChild(document.createTextNode(n.data));
        else root.appendChild(cloneStyled(n));
      }
      const box = conv(r, ctx.layer);
      if (!inDoc(box, ctx.layer)) return;
      box.w += 2;
      const runTag = (run[0] && run[0].nodeType === 1 && run[0].localName) || el.localName || "span";
      const runFont = (cs.fontFamily || "").split(",")[0].replace(/["']/g, "").trim().slice(0, 22);
      textItem(
        { ...box, layer: ctx.layer, key: ctx.key(), op: ctx.op, clip: clipFor(r, ctx.clip, ctx.layer), parentBox: ctx.boxItem, blend: ctx.blend || "", meta: { tag: runTag, w: Math.round(box.w), h: Math.round(box.h), font: runFont, fs: Math.round(parseFloat(cs.fontSize) || 14) } },
        root,
        { ...box },
        cs,
        ctx.layer,
      );
    }

    function lineItem(pts, stroke, sw, dash, ctx, key) {
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      return add({
        kind: "line",
        x: Math.min(...xs),
        y: Math.min(...ys),
        w: Math.max(...xs) - Math.min(...xs),
        h: Math.max(...ys) - Math.min(...ys),
        pts,
        stroke,
        sw,
        dash,
        placed: 0,
        shut: false,
        edit: false,
        owner: null,
        layer: ctx.layer,
        key,
        op: ctx.op,
        clip: null,
        parentBox: ctx.boxItem,
        sig: pts.length + stroke,
      });
    }

    function emitBox(el, cs, r, ctx, key, forceRect) {
      if (el === html) return null;
      const tag = el.localName;
      const bgc = cs.backgroundColor;
      const bgi = cs.backgroundImage;
      const bgVisible = (alphaOf(bgc) > 0.01 && !sameColor(bgc, pageBg.color)) || bgi !== "none";
      if (el === body && pageBg.from === body) return null;
      const sides = ["top", "right", "bottom", "left"].map((s) => {
        const w = parseFloat(cs.getPropertyValue(`border-${s}-width`)) || 0;
        const st = cs.getPropertyValue(`border-${s}-style`);
        const c = cs.getPropertyValue(`border-${s}-color`);
        return w > 0 && st !== "none" && st !== "hidden" && alphaOf(c) > 0.02 ? { s, w, st, c } : null;
      });
      const nb = sides.filter(Boolean).length;
      const shadow = cs.boxShadow && cs.boxShadow !== "none";
      const backdrop = cs.backdropFilter && cs.backdropFilter !== "none";
      const b = conv(r, ctx.layer);
      if (tag === "hr") {
        const c = sides[0] ? sides[0].c : alphaOf(bgc) > 0.01 ? bgc : "rgb(200,200,200)";
        const y = b.y + b.h / 2;
        lineItem([{ x: b.x, y }, { x: b.x + b.w, y }], c, Math.max(1, Math.min(b.h, 2)), null, ctx, key);
        return null;
      }
      const sameAsPage = alphaOf(bgc) > 0.01 && sameColor(bgc, pageBg.color) && bgi === "none";
      if (!forceRect && !bgVisible && !shadow && !backdrop) {
        if (nb === 0) return null;
        if (nb < 4) {
          for (const sd of sides) {
            if (!sd) continue;
            const hw = sd.w / 2;
            let pts;
            if (sd.s === "top") pts = [{ x: b.x, y: b.y + hw }, { x: b.x + b.w, y: b.y + hw }];
            else if (sd.s === "bottom") pts = [{ x: b.x, y: b.y + b.h - hw }, { x: b.x + b.w, y: b.y + b.h - hw }];
            else if (sd.s === "left") pts = [{ x: b.x + hw, y: b.y }, { x: b.x + hw, y: b.y + b.h }];
            else pts = [{ x: b.x + b.w - hw, y: b.y }, { x: b.x + b.w - hw, y: b.y + b.h }];
            const dash = sd.st === "dashed" ? `${sd.w * 3} ${sd.w * 2}` : sd.st === "dotted" ? `${sd.w} ${sd.w * 1.5}` : null;
            lineItem(pts, sd.c, sd.w, dash, ctx, key);
          }
          return null;
        }
      }
      if (sameAsPage && nb === 0 && !shadow && !backdrop && !forceRect) return null;
      const cssText = styleString(cs, RECT_PROPS);
      return add({
        kind: "rect",
        blend: cs.mixBlendMode !== "normal" ? cs.mixBlendMode : ctx.blend || "",
        big: b.w * b.h > vw * vh * 0.4,
        ...b,
        css: cssText,
        radius: cs.borderRadius,
        draw: null,
        styled: false,
        layer: ctx.layer,
        key,
        op: ctx.op,
        clip: clipFor(r, ctx.clip, ctx.layer),
        parentBox: ctx.boxItem,
        sig: cssText,
        meta: tag !== "pseudo" ? {
          tag,
          w: Math.round(b.w),
          h: Math.round(b.h),
          font: (cs.fontFamily || "").split(",")[0].replace(/["']/g, "").trim().slice(0, 22),
          fs: Math.round(parseFloat(cs.fontSize) || 14),
        } : null,
      });
    }

    // Decorative ::before/::after on containers (overlays, glows, standalone icons).
    // Their boxes aren't exposed, so derive them from the host box and the pseudo's insets.
    const PSEUDO_EL = { localName: "pseudo" };
    function emitPseudoBox(el, cs, r, ctx, which, empty) {
      const ps = getComputedStyle(el, which);
      const c = ps.content;
      if (!c || c === "none" || c === "normal" || ps.display === "none" || ps.visibility !== "visible") return;
      const pop = parseFloat(ps.opacity);
      if (!(pop > 0.03)) return;
      const n = (v) => parseFloat(v) || 0;
      const w = parseFloat(ps.width);
      const h = parseFloat(ps.height);
      if (!(w > 0 && h > 0)) return;
      const pad = {
        l: r.left + n(cs.borderLeftWidth), t: r.top + n(cs.borderTopWidth),
        r: r.right - n(cs.borderRightWidth), b: r.bottom - n(cs.borderBottomWidth),
      };
      let L;
      let T;
      if (ps.position === "absolute") {
        if (cs.position === "static") return; // containing block is some other ancestor
        const bw = w + n(ps.paddingLeft) + n(ps.paddingRight) + n(ps.borderLeftWidth) + n(ps.borderRightWidth);
        const bh = h + n(ps.paddingTop) + n(ps.paddingBottom) + n(ps.borderTopWidth) + n(ps.borderBottomWidth);
        L = ps.left !== "auto" ? pad.l + n(ps.left) : ps.right !== "auto" ? pad.r - n(ps.right) - bw : pad.l;
        T = ps.top !== "auto" ? pad.t + n(ps.top) : ps.bottom !== "auto" ? pad.b - n(ps.bottom) - bh : pad.t;
        const m = ps.transform.match(/^matrix\(([^)]+)\)$/);
        if (m) {
          const k = m[1].split(",").map(Number);
          L += k[4];
          T += k[5];
        }
        const fake = { left: L, top: T, right: L + bw, bottom: T + bh, width: bw, height: bh };
        if (!intersect(ltrb(fake), ctx.clip)) return;
        emitBox(PSEUDO_EL, ps, fake, { ...ctx, op: ctx.op * pop }, ctx.key(), false);
      } else {
        const cl = pad.l + n(cs.paddingLeft);
        const ct = pad.t + n(cs.paddingTop);
        const cw = pad.r - n(cs.paddingRight) - cl;
        const ch = pad.b - n(cs.paddingBottom) - ct;
        const align = (ps.alignSelf !== "auto" ? ps.alignSelf : cs.alignItems) || "";
        const vAlign = () => (/center/.test(align) ? ct + (ch - h) / 2 : /end/.test(align) ? ct + ch - h : ct);
        if (empty) {
          // the only content of an icon-ish element: centre it in the content box
          L = cl + Math.max(0, (cw - w) / 2);
          T = ct + Math.max(0, (ch - h) / 2);
        } else if (/flex/.test(cs.display) && /^row/.test(cs.flexDirection)) {
          // icon before the first / after the last item of a flex row (chevrons, arrows)
          const kidsR = [...el.children]
            .filter((k) => css(k).display !== "none" && css(k).position !== "absolute" && css(k).position !== "fixed")
            .map((k) => k.getBoundingClientRect())
            .filter((k) => k.width || k.height);
          if (!kidsR.length) return;
          const gap = n(cs.columnGap);
          if (which === "::after") L = kidsR[kidsR.length - 1].right + gap + n(ps.marginLeft);
          else L = kidsR[0].left - gap - n(ps.marginRight) - w;
          T = vAlign();
        } else return;
        const fake = { left: L, top: T, right: L + w, bottom: T + h, width: w, height: h };
        if (!intersect(ltrb(fake), ctx.clip)) return;
        emitBox(PSEUDO_EL, ps, fake, { ...ctx, op: ctx.op * pop }, ctx.key(), false);
      }
    }

    function mediaFor(el, cs, r, ctx) {
      const tag = el.localName;
      const fit = `object-fit:${cs.objectFit};object-position:${cs.objectPosition};`;
      if (tag === "img") {
        const src = imgSrc(el);
        if (!src) return null;
        const m = document.createElement("img");
        m.src = src;
        m.decoding = "async";
        m.setAttribute("style", fit + "display:block;");
        m.draggable = false;
        return { el: m, sig: src };
      }
      if (tag === "svg") {
        const m = cloneStyled(el);
        m.setAttribute("width", "100%");
        m.setAttribute("height", "100%");
        m.style.display = "block";
        m.style.overflow = "visible";
        m.style.margin = "0";
        m.style.position = "static";
        // the box we draw is the transformed bounding box; keep only a pure rotation/flip
        const mt = cs.transform.match(/^matrix\(([^)]+)\)$/);
        const k = mt ? mt[1].split(",").map(Number) : null;
        m.style.transform = k && Math.abs(Math.hypot(k[0], k[1]) - 1) < 0.02 && Math.abs(Math.hypot(k[2], k[3]) - 1) < 0.02 ? `matrix(${k[0]},${k[1]},${k[2]},${k[3]},0,0)` : "none";
        m.style.transformOrigin = "50% 50%";
        const h = m.outerHTML;
        return { el: m, sig: h.length + ":" + h.slice(0, 160) };
      }
      const imgOf = (src, extra) => {
        const m = document.createElement("img");
        m.src = src;
        m.setAttribute("style", (extra || "") + "display:block;width:100%;height:100%;");
        m.draggable = false;
        return { el: m, sig: src.slice(0, 120) + src.length };
      };
      if (tag === "canvas" || tag === "iframe" || tag === "embed" || tag === "object") {
        // 仅当页面确实存在可见大型 iframe 时，将全屏底层 canvas 视为透明穿透层；否则正常截取 WebGL 画面
        const hasLargeIframe = () => {
          for (const f of document.querySelectorAll("iframe")) {
            const fr = f.getBoundingClientRect();
            if (fr.width > 120 && fr.height > 120) return true;
          }
          return false;
        };
        if (tag === "canvas") {
          const own = canvasPixels(el);
          if (own) return { el: own, sig: `canvas:${own.width}x${own.height}` };
          const crop = cropShot(shot, r);
          // 针对 Three.js / WebGL（preserveDrawingBuffer: false）实时镜像捕获 live 3D 画面，并以 cropShot 作为首帧托底
          let stream = null;
          if (typeof el.captureStream === "function" && el.width > 8 && el.height > 8) {
            try {
              stream = el.captureStream(24);
              if (stream && stream.getVideoTracks().length) {
                liveCanvasStreams.push(stream);
              } else {
                stream = null;
              }
            } catch (_) {
              stream = null;
            }
          }
          if (stream) {
            const wrap = document.createElement("div");
            wrap.className = "webgl-wrap";
            wrap.setAttribute("style", "position:relative;width:100%;height:100%;overflow:hidden;display:block;");
            if (crop) {
              crop.setAttribute("style", "position:absolute;inset:0;width:100%;height:100%;display:block;");
              wrap.appendChild(crop);
            }
            const v = document.createElement("video");
            v.setAttribute("muted", "");
            v.setAttribute("playsinline", "");
            v.setAttribute("autoplay", "");
            v.setAttribute("data-play", "");
            v.setAttribute("style", "position:absolute;inset:0;width:100%;height:100%;object-fit:fill;display:block;");
            v._liveStream = stream;
            wrap.appendChild(v);
            return { el: wrap, sig: `webgl:${el.width}x${el.height}:${Math.round(r.left)},${Math.round(r.top)}` };
          }
          if (crop) return { el: crop, sig: `shot:${Math.round(r.left)},${Math.round(r.top)}:${crop.width}x${crop.height}` };
          if (ctx && (ctx.layer === "under" || (r.width >= innerWidth * 0.72 && r.height >= innerHeight * 0.72 && hasLargeIframe()))) {
            const bg = document.createElement("div");
            bg.setAttribute("style", "background:transparent;");
            return { el: bg, sig: "canvas-under" };
          }
        } else {
          const crop = cropShot(shot, r);
          if (crop) return { el: crop, sig: `shot:${Math.round(r.left)},${Math.round(r.top)}:${crop.width}x${crop.height}` };
        }
      }
      if (tag === "video") {
        const url = videoUrl(el);
        if (url) {
          const v = document.createElement("video");
          v.setAttribute("src", url);
          v.setAttribute("muted", "");
          v.setAttribute("playsinline", "");
          v.setAttribute("preload", "auto");
          if (el.loop || el.autoplay || !el.paused) v.setAttribute("loop", "");
          if (!el.paused || el.autoplay) v.setAttribute("data-play", "");
          if (el.crossOrigin) v.setAttribute("crossorigin", el.crossOrigin);
          if (el.currentTime > 0) v.setAttribute("data-t", String(el.currentTime));
          if (el.poster) v.setAttribute("poster", el.poster);
          v.setAttribute("style", fit + "display:block;width:100%;height:100%;");
          return { el: v, sig: url };
        }
        const crop = cropShot(shot, r);
        if (crop) return { el: crop, sig: `vshot:${Math.round(r.left)},${Math.round(r.top)}` };
        if (el.poster) {
          const m = document.createElement("img");
          m.src = el.poster;
          m.setAttribute("style", fit + "display:block;");
          return { el: m, sig: el.poster.slice(0, 200) };
        }
        if (el.videoWidth) {
          try {
            const c = document.createElement("canvas");
            c.width = el.videoWidth;
            c.height = el.videoHeight;
            c.getContext("2d").drawImage(el, 0, 0);
            c.setAttribute("style", fit + "display:block;width:100%;height:100%;");
            return { el: c, sig: `vf:${c.width}x${c.height}` };
          } catch (_) {}
        }
        const d = document.createElement("div");
        d.setAttribute("style", "background:#111;");
        return { el: d, sig: "video" };
      }
      if (tag === "canvas") {
        const own = canvasPixels(el);
        if (own) return { el: own, sig: `canvas:${own.width}x${own.height}` };
        return null;
      }
      // iframe / embed / object
      const d = document.createElement("div");
      let host = "";
      try {
        host = new URL(el.src || el.data || "", location.href).hostname.replace(/^www\./, "");
      } catch (_) {}
      d.setAttribute(
        "style",
        "background:rgba(128,136,152,0.12);backdrop-filter:blur(8px);display:flex;align-items:center;justify-content:center;font:500 12px/1.2 -apple-system,system-ui,sans-serif;color:rgba(128,136,152,0.85);letter-spacing:.01em;",
      );
      d.textContent = host ? `嵌入预览 · ${host}` : "嵌入内容";
      return { el: d, sig: "frame:" + host };
    }

    function emitMedia(el, cs, r, ctx, key) {
      let src = el;
      let scs = cs;
      if (el.localName === "picture") {
        src = el.querySelector("img");
        if (!src) return;
        scs = css(src);
      }
      const m = mediaFor(src, scs, r, ctx);
      if (!m) return;
      const b = conv(r, ctx.layer);
      add({
        kind: "image",
        ...b,
        blend: cs.mixBlendMode !== "normal" ? cs.mixBlendMode : ctx.blend || "",
        media: m.el,
        frame: styleString(cs, ["border-top-width", "border-right-width", "border-bottom-width", "border-left-width", "border-top-style", "border-right-style", "border-bottom-style", "border-left-style", "border-top-color", "border-right-color", "border-bottom-color", "border-left-color"]),
        radius: cs.borderRadius,
        shadow: cs.boxShadow !== "none" ? cs.boxShadow : "",
        bg: alphaOf(cs.backgroundColor) > 0.01 ? cs.backgroundColor : "",
        draw: null,
        styled: false,
        layer: ctx.layer,
        key,
        op: ctx.op,
        clip: clipFor(r, ctx.clip, ctx.layer),
        parentBox: ctx.boxItem,
        sig: m.sig,
        meta: {
          tag: src.localName || el.localName,
          w: Math.round(b.w),
          h: Math.round(b.h),
          font: "",
          fs: 0,
        },
      });
    }

    function emitForm(el, cs, r, ctx, key) {
      const tag = el.localName;
      const type = (el.getAttribute("type") || "").toLowerCase();
      if (type === "hidden") return;
      const b = conv(r, ctx.layer);
      if (tag === "input" && (type === "checkbox" || type === "radio")) {
        const accent = cs.accentColor && cs.accentColor !== "auto" ? cs.accentColor : "#0B6CFF";
        const s = document.createElementNS(SVGNS, "svg");
        s.setAttribute("viewBox", "0 0 16 16");
        s.setAttribute("width", "100%");
        s.setAttribute("height", "100%");
        const on = el.checked;
        s.innerHTML =
          type === "radio"
            ? `<circle cx="8" cy="8" r="7" fill="#fff" stroke="${on ? accent : "#767676"}" stroke-width="1.2"/>${on ? `<circle cx="8" cy="8" r="4" fill="${accent}"/>` : ""}`
            : `<rect x="1" y="1" width="14" height="14" rx="2.5" fill="${on ? accent : "#fff"}" stroke="${on ? accent : "#767676"}" stroke-width="1.2"/>${on ? '<path d="M4.2 8.3 L7 11 L12 5.4" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' : ""}`;
        add({
          kind: "image", ...b, media: s, frame: "", radius: "0px", shadow: "", bg: "",
          draw: null, styled: false, layer: ctx.layer, key, op: ctx.op, clip: null,
          parentBox: ctx.boxItem, sig: type + on,
          meta: { tag: el.localName || "input", w: Math.round(b.w), h: Math.round(b.h), font: "", fs: 0 },
        });
        return;
      }
      const boxIt = emitBox(el, cs, r, ctx, key, false);
      let text = "";
      let ph = false;
      if (tag === "select") text = (el.selectedOptions && el.selectedOptions[0] && el.selectedOptions[0].text) || "";
      else if (["submit", "button", "reset"].includes(type)) text = el.value || (type === "submit" ? "Submit" : type === "reset" ? "Reset" : "");
      else if (type === "password") text = "•".repeat((el.value || "").length);
      else if (["range", "color", "file", "image"].includes(type)) text = "";
      else text = el.value || "";
      if (!text && el.placeholder) {
        text = el.placeholder;
        ph = true;
      }
      if (!text.trim()) return;
      const root = document.createElement("div");
      const pad = (side) =>
        (parseFloat(cs.getPropertyValue(`padding-${side}`)) || 0) + (parseFloat(cs.getPropertyValue(`border-${side}-width`)) || 0);
      const isButton = ["submit", "button", "reset"].includes(type);
      let st = styleString(cs, TEXT_PROPS);
      st += `padding:${pad("top")}px ${pad("right")}px ${pad("bottom")}px ${pad("left")}px;margin:0;box-sizing:border-box;width:100%;height:100%;overflow:hidden;`;
      st += tag === "textarea" ? "display:block;white-space:pre-wrap;" : `display:flex;align-items:center;white-space:pre;${isButton ? "justify-content:center;" : ""}`;
      if (ph) st += `color:${getComputedStyle(el, "::placeholder").color};-webkit-text-fill-color:currentColor;`;
      root.setAttribute("style", st);
      root.textContent = text;
      textItem(
        { ...b, layer: ctx.layer, key: key + 0.5, op: ctx.op, clip: clipFor(r, ctx.clip, ctx.layer), parentBox: boxIt || ctx.boxItem },
        root,
        { ...b },
        cs,
        ctx.layer,
      );
    }

    function walk(el, ctx, parent) {
      if (items.length >= MAX_ITEMS) return;
      const tag = el.localName;
      if (SKIP.has(tag) || el === env.host || el.hasAttribute("data-swarm-ignore")) return;
      const cs = css(el);
      const disp = cs.display;
      if (disp === "none") return;
      if (disp === "contents") {
        // transparent wrapper (incl. <slot>): its loose text still renders, styled by it
        let run = [];
        const flushRun = () => {
          if (ctx.key && run.some((n) => /\S/.test(n.data))) emitRun(el, cs, run, ctx);
          run = [];
        };
        for (const c of kidsOf(el)) {
          if (c.nodeType === 3) run.push(c);
          else if (c.nodeType === 1) {
            flushRun();
            walk(c, ctx, parent);
          }
        }
        flushRun();
        return;
      }
      const op = ctx.op * parseFloat(cs.opacity);
      if (!(op > 0.03)) return;
      const rawR = el.getBoundingClientRect();
      let stickyShiftY = ctx.stickyShiftY || 0;
      const pos = cs.position;
      if (pos === "sticky" && ctx.layer === "world") {
        // 彻底修复 position:sticky（如 GitHub README 栏）被错误固定在视口顶部的 bug：
        // sticky 元素始终归属 world 文档流；若抓拍时恰好处于吸顶状态，自动还原回其父容器顶部自然坐标
        const topPx = parseFloat(cs.top);
        if (!isNaN(topPx) && Math.abs(rawR.top - oy - topPx) < 3 && el.parentElement) {
          const pr = el.parentElement.getBoundingClientRect();
          const pcs = css(el.parentElement);
          const natTop = pr.top + (parseFloat(pcs.paddingTop) || 0) + (parseFloat(pcs.borderTopWidth) || 0);
          if (natTop < rawR.top - 2) {
            stickyShiftY = natTop - rawR.top;
          }
        }
      }
      const r = stickyShiftY
        ? { left: rawR.left, top: rawR.top + stickyShiftY, right: rawR.right, bottom: rawR.bottom + stickyShiftY, width: rawR.width, height: rawR.height }
        : rawR;
      // "visually hidden" accessibility text: 1px boxes, clip:rect(0 0 0 0), clip-path:inset(50%)
      // (html/body overflow belongs to the viewport, so a 0px-tall body clips nothing)
      const clipsSelf = el !== html && el !== body && el !== env.scroller && cs.overflowX !== "visible" && cs.overflowY !== "visible";
      if (clipsSelf && (r.width <= 2 || r.height <= 2)) return;
      if (cs.position === "absolute" && /rect\(0px,? 0px,? 0px,? 0px\)/.test(cs.clip)) return;
      if (/inset\(50%\)|circle\(0px/.test(cs.clipPath)) return;
      if (cs.float !== "none" && r.width > 1 && r.height > 1) {
        const n = (p) => parseFloat(cs.getPropertyValue(p)) || 0;
        floats.push({ el, side: cs.float, l: r.left - n("margin-left"), t: r.top - n("margin-top"), r: r.right + n("margin-right"), b: r.bottom + n("margin-bottom") });
      }
      let layer = ctx.layer;
      let clip = ctx.clip;
      let zTop = ctx.zTop;
      let posd = ctx.posd;
      const ownZ = cs.zIndex !== "auto" ? parseInt(cs.zIndex, 10) : null;
      const effZ = ownZ != null && !isNaN(ownZ) ? ownZ : zTop;
      // 跳过外部页面自带的悬浮自定义光标（避免重复抓拍成静态圆圈）
      if (pos === "fixed" && cs.pointerEvents === "none" && effZ != null && effZ > 50000 && r.width <= 140 && r.height <= 140) return;
      if (pos === "fixed") {
        if (effZ != null && effZ < 0) {
          layer = "under";
          clip = viewClip;
        } else if (layer !== "over") {
          layer = "over";
          clip = viewClip;
        }
      }
      // z-index counts for positioned boxes and for flex/grid items (even when static)
      const pe = el.parentElement;
      const flexItem = pos === "static" && pe && /flex|grid/.test(css(pe).display);
      if (pos !== "static" || flexItem) {
        if (cs.zIndex !== "auto") {
          if (zTop == null) zTop = parseInt(cs.zIndex, 10) || 0;
        } else if (pos !== "static") posd = true;
      }
      const keyFn = () => (zTop || 0) * 1e7 + (posd ? 5e6 : 0) + order++;
      if (layer === "over" && ctx.layer !== "over" && r.top <= 4 && r.width >= vw * 0.8 && r.height > 20 && r.height <= 200) {
        bars.push({ node: null, r, start: items.length, key: (zTop || 0) * 1e7 + (posd ? 5e6 : 0) + order - 0.5 });
      }
      const isScroller = !env.isRoot && el === env.scroller;
      const kidLayer = isScroller ? "world" : layer;
      const box = conv(r, layer);
      const visible = cs.visibility === "visible";
      const sized = r.width >= 1 && r.height >= 1;
      const emit = visible && sized && !!intersect(ltrb(r), clip) && inDoc(box, layer);

      const node = {
        el, tag, cls: (el.getAttribute && el.getAttribute("class")) || "", layer,
        start: items.length, end: items.length, kids: [], box,
      };
      (parent ? parent.kids : roots).push(node);

      if (REPLACED.has(tag) || FORMS.has(tag)) {
        if (emit) {
          if (FORMS.has(tag)) emitForm(el, cs, r, { ...ctx, layer, clip, op }, keyFn());
          else emitMedia(el, cs, r, { ...ctx, layer, clip, op }, keyFn());
        }
        node.end = items.length;
        return;
      }

      let boxItem = ctx.boxItem;
      if (emit) {
        const b = emitBox(el, cs, r, { ...ctx, layer, clip, op }, keyFn(), false);
        if (b) boxItem = b;
      }

      let kidClip = clip;
      if (isScroller) {
        kidClip = fullClip;
        portKey = keyFn();
      }
      const clipX = cs.overflowX !== "visible";
      const clipY = cs.overflowY !== "visible";
      if (el !== html && el !== body && !isScroller && (clipX || clipY)) {
        const bl = parseFloat(cs.borderLeftWidth) || 0;
        const bt = parseFloat(cs.borderTopWidth) || 0;
        const br = parseFloat(cs.borderRightWidth) || 0;
        const bb = parseFloat(cs.borderBottomWidth) || 0;
        kidClip = intersect(clip, {
          l: clipX ? r.left + bl : clip.l,
          t: clipY ? r.top + bt : clip.t,
          r: clipX ? r.right - br : clip.r,
          b: clipY ? r.bottom - bb : clip.b,
        });
        if (!kidClip) {
          node.end = items.length;
          return;
        }
      }
      const blend = cs.mixBlendMode !== "normal" ? cs.mixBlendMode : ctx.blend;
      const kctx = { op, layer: kidLayer, clip: kidClip, zTop, posd, boxItem, key: keyFn, blend, stickyShiftY };

      // Decide: one text leaf, or a mix of text runs and nested blocks.
      // Closed <details> and content-visibility:hidden still report real boxes for
      // content that isn't painted, so only the summary (or nothing) gets built.
      if (cs.contentVisibility === "hidden") {
        node.end = items.length;
        return;
      }
      let kids = kidsOf(el);
      if (tag === "details" && !el.open) {
        const sum = kids.find((n) => n.nodeType === 1 && n.localName === "summary");
        kids = sum ? [sum] : [];
      }
      const emptyEl = !kids.some((k) => (k.nodeType === 3 && /\S/.test(k.data)) || k.nodeType === 1);
      const pctx = { ...kctx, layer, clip };
      const directText = kids.some((n) => n.nodeType === 3 && /\S/.test(n.data));
      const kinds = [];
      let allRun = !el.shadowRoot;
      let anyText = directText;
      for (const n of kids) {
        if (n.nodeType === 3) {
          kinds.push(1);
          continue;
        }
        if (n.nodeType !== 1 || SKIP.has(n.localName)) {
          kinds.push(0);
          continue;
        }
        const d = css(n).display;
        if (d === "none") {
          kinds.push(0);
          continue;
        }
        let inl = false;
        const nt = n.localName;
        if (n.shadowRoot || nt === "slot") inl = false;
        else if (nt === "br" || nt === "wbr") inl = true;
        else if (d === "inline") inl = allInline(n);
        else if (directText && d.startsWith("inline")) inl = true;
        if (inl && !anyText && /\S/.test(n.textContent)) anyText = true;
        kinds.push(inl ? 1 : 2);
        if (!inl) allRun = false;
      }

      if (allRun && anyText && !isScroller) {
        if (visible && sized && emit) emitLeaf(el, cs, r, { ...kctx, layer }, keyFn());
        node.end = items.length;
        return;
      }
      // (text leaves carry their pseudos inside the clone instead)
      if (emit && visible) emitPseudoBox(el, cs, r, pctx, "::before", emptyEl);
      const afterPseudo = () => {
        if (emit && visible) emitPseudoBox(el, cs, r, pctx, "::after", emptyEl);
      };

      let run = [];
      const flush = () => {
        if (!run.length) return;
        const hasText = run.some((n) => (n.nodeType === 3 ? /\S/.test(n.data) : /\S/.test(n.textContent)));
        if (hasText) {
          if (visible) emitRun(el, cs, run, kctx);
        } else {
          for (const n of run) if (n.nodeType === 1) walk(n, kctx, node);
        }
        run = [];
      };
      kids.forEach((n, i) => {
        if (kinds[i] === 1) run.push(n);
        else if (kinds[i] === 2) {
          flush();
          walk(n, kctx, node);
        }
      });
      flush();
      afterPseudo();
      node.end = items.length;
    }

    const rootLayer = env.isRoot ? "world" : "under";
    const rootClip = env.isRoot ? fullClip : viewClip;
    walk(html, { op: 1, layer: rootLayer, clip: rootClip, zTop: null, posd: false, boxItem: null }, null);

    // --------------------------------------------- repeated components (dup)
    const groups = [];
    const kindsSig = (n) => {
      let s = "";
      for (let i = n.start; i < n.end; i++) s += items[i].kind[0];
      return s;
    };
    const similar = (a, b, loose) =>
      a.w > 0 && b.w > 0 && a.h > 0 && b.h > 0 && a.h / b.h < 1.8 && b.h / a.h < 1.8 && (loose || (a.w / b.w < 1.6 && b.w / a.w < 1.6));
    function findGroups(node, inCopy) {
      if (inCopy) return;
      const buckets = new Map();
      for (const k of node.kids) {
        const n = k.end - k.start;
        if (n < 1 || n > 48) continue;
        // long single paragraphs read better typed than duplicated
        if (n === 1 && items[k.start].kind === "text" && items[k.start].text.length > 40) continue;
        const sig = `${k.tag}|${k.cls}|${k.layer}|${kindsSig(k)}`;
        if (!buckets.has(sig)) buckets.set(sig, []);
        buckets.get(sig).push(k);
      }
      const copies = new Set();
      for (const list of buckets.values()) {
        if (list.length < 2) continue;
        const m = list[0];
        const loose = m.end - m.start === 1 && items[m.start].kind === "text";
        const members = list.filter((k) => similar(k.box, m.box, loose));
        if (members.length < 2) continue;
        const g = { id: groups.length, master: members[0], copies: members.slice(1) };
        groups.push(g);
        for (const c of g.copies) copies.add(c);
      }
      for (const k of node.kids) findGroups(k, copies.has(k));
    }
    for (const r of roots) findGroups(r, false);

    for (const g of groups) {
      for (const c of g.copies) {
        for (let i = c.start; i < c.end; i++) {
          const it = items[i];
          if (it.copyOf) continue;
          it.copyOf = items[g.master.start + (i - c.start)];
          it.group = g;
        }
      }
    }

    const twinKey = new Map();
    for (const it of items) {
      if (it.kind !== "text" || it.copyOf || !it.text) continue;
      const k = `${it.layer}|${Math.round(it.tb.x / 4)}|${Math.round(it.tb.y / 4)}|${it.text}`;
      const m = twinKey.get(k);
      if (m) {
        it.twinOf = m;
        (m._twins = m._twins || []).push(it);
      } else twinKey.set(k, it);
    }

    // ------------------------------------------------------------- tasks
    const tasks = [];
    const mk = (y, spec, deps, layer) => {
      const t = { id: tasks.length, y, spec, deps, state: "wait", doneAt: 0, layer };
      tasks.push(t);
      return t;
    };
    const KIND_TASK = { rect: "rect", image: "image", text: "text", line: "line" };
    for (const it of items) {
      if (it.copyOf) continue;
      if (it.twinOf) {
        it.final = it.twinOf.final;
        continue;
      }
      const deps = it.parentBox && it.parentBox.final ? it.parentBox.final : [];
      const y = it.kind === "text" ? it.tb.y : it.y;
      it.task = mk(y, { type: KIND_TASK[it.kind], it }, deps, it.layer);
      it.final = [it.task];
    }
    // inner groups first so outer copies can wait for them
    for (let gi = groups.length - 1; gi >= 0; gi--) {
      const g = groups[gi];
      const mItems = items.slice(g.master.start, g.master.end);
      const masterFinals = [];
      for (const it of mItems) if (it.final) masterFinals.push(...it.final);
      if (g.master.start < g.master.end && items[g.master.start].parentBox && items[g.master.start].parentBox.final)
        masterFinals.push(...items[g.master.start].parentBox.final);
      g.src = { items: mItems, box: g.master.box };
      g.dst = g.copies.map((c, k) => {
        const its = items.slice(c.start, c.end).filter((it) => it.group === g);
        const minY = Math.min(...its.map((it) => (it.kind === "text" ? it.tb.y : it.y)));
        const task = mk(minY, { type: "dup", g, k }, masterFinals, c.layer);
        for (const it of its) {
          it.dupTask = task;
          it.final = [task];
          const m = it.copyOf;
          let type = null;
          if (it.kind === "text" && it.sig !== m.sig) type = "edit";
          else if (it.kind === "image" && it.sig !== m.sig) type = "swap";
          else if (it.kind === "rect" && it.sig !== m.sig) type = "restyle";
          if (type) {
            it.editTask = mk(it.kind === "text" ? it.tb.y : it.y, { type, it }, [task], it.layer);
            it.final = [task, it.editTask];
          }
        }
        return { items: its, box: c.box, task };
      });
    }

    // -------------------------------------------------- guides & snapping
    const guides = [];
    const texts = items.filter((it) => it.kind === "text" && it.task && it.layer === "world" && it.fs >= 13 && it.tb.w > 30);
    const BAND = 900;
    const bands = new Map();
    for (const it of texts) {
      const k = Math.floor(it.tb.y / BAND);
      if (!bands.has(k)) bands.set(k, []);
      bands.get(k).push(it);
    }
    for (const [, list] of [...bands.entries()].sort((a, b) => a[0] - b[0])) {
      if (guides.length >= 16) break;
      const byX = new Map();
      for (const it of list) {
        const x = Math.round(it.tb.x);
        if (!byX.has(x)) byX.set(x, []);
        byX.get(x).push(it);
      }
      let best = null;
      for (const [x, l] of byX) if (l.length >= 3 && (!best || l.length > best[1].length)) best = [x, l];
      if (best) {
        const top = Math.min(...best[1].map((m) => m.tb.y));
        const members = best[1].filter((m) => m.tb.y < top + 450).sort((a, b) => b.fs - a.fs).slice(0, 2);
        const g = { axis: "x", pos: best[0], cur: best[0], op: 1, flash: 0, dragging: false, vis: false };
        guides.push(g);
        const gy = Math.min(...members.map((m) => m.tb.y)) - 30;
        g.task = mk(gy, { type: "guide", g }, [], "world");
        g.deps = [];
        for (const m of members) {
          m.task.spec.snap = g;
          m.task.spec.snapDx = m.tb.x - best[0];
          g.deps.push(m.task);
        }
      }
      const byY = new Map();
      for (const it of list) {
        const y = Math.round(it.tb.y);
        if (!byY.has(y)) byY.set(y, []);
        byY.get(y).push(it);
      }
      let row = null;
      for (const [y, l] of byY) if (l.length >= 3 && (!row || l.length > row[1].length)) row = [y, l];
      if (row) {
        const m = row[1].find((it) => !it.task.spec.snap);
        if (m) {
          const g = { axis: "y", pos: row[0], cur: row[0], op: 1, flash: 0, dragging: false, vis: false };
          guides.push(g);
          g.task = mk(row[0] - 30, { type: "guide", g }, [], "world");
          g.deps = [m.task];
          m.task.spec.snap = g;
        }
      }
    }
    for (const it of items) if (it.kind === "text" && it.task && it.fs >= 28 && it.tb.h < 400) it.task.spec.grow = true;
    // deps always have lower ids, so one reverse pass propagates the earliest need
    for (const t of tasks) t.gate = t.y;
    for (let i = tasks.length - 1; i >= 0; i--) for (const d of tasks[i].deps) if (tasks[i].gate < d.gate) d.gate = tasks[i].gate;

    // A sticky header that is transparent at the top of the page still needs
    // something behind it once content scrolls underneath (sites add it on scroll).
    const backdrops = [];
    if (pageBg.image === "none")
      for (const b of bars) {
        const area = b.r.width * b.r.height;
        const covered = items.some(
          (it) => it.id >= b.start && it.layer === "over" && it.kind === "rect" && it.w * it.h >= area * 0.85 && /rgba?\(/.test(it.css) && !/background-color:\s*rgba\([^)]*,\s*0(\.\d+)?\)/.test(it.css),
        );
        if (!covered) backdrops.push({ x: b.r.left, y: b.r.top, w: b.r.width, h: b.r.height, key: b.key, color: pageBg.color });
      }

    return { items, tasks, groups, guides, docW, docH, backdrops, portKey };
  }

  // -------------------------------------------------------------- text reveal

  function wsOf(n, root) {
    for (let e = n; e && e !== root.parentNode; e = e.parentNode) {
      const w = e.style && e.style.whiteSpace;
      if (w) return w;
    }
    return "normal";
  }

  function prepText(it) {
    const live = it.full.cloneNode(true);
    const units = [];
    let seq = "";
    const boxes = [];
    (function rec(n, box) {
      for (const c of [...n.childNodes]) {
        if (c.nodeType === 3) {
          let s = c.data;
          const ws = wsOf(n, live);
          if (!/^pre|break-spaces/.test(ws)) s = s.replace(/[\t\n\r ]+/g, " ");
          if (!s.length) {
            c.remove();
            continue;
          }
          units.push({ t: c, s, len: s.length, box });
          seq += s;
        } else if (c.nodeType === 1) {
          // media, and empty styled boxes (mask icons, dots, swatches) appear in one keystroke
          if (ATOMIC.has(c.localName) || c instanceof SVGElement || (!/\S/.test(c.textContent) && c.style && boxyStyle(c.style))) {
            units.push({ e: c, len: 1, box, on: true });
            seq += "□";
          } else {
            const b = c.style && boxyStyle(c.style) ? c : box;
            if (b === c) boxes.push(c);
            rec(c, b);
          }
        }
      }
    })(live, null);
    for (const u of units) {
      if (u.t) u.t.data = "";
      else {
        u.e.style.visibility = "hidden";
        u.on = false;
      }
    }
    for (const b of boxes) {
      b.style.visibility = "hidden";
      b.__on = false;
    }
    it.live = live;
    it.units = units;
    it.seq = seq;
    it.total = seq.length;
    it.shown = 0;
    it.rshown = 0;
  }

  function reveal(it, n) {
    let left = n;
    let last = null;
    for (const u of it.units) {
      const k = left <= 0 ? 0 : left >= u.len ? u.len : left;
      left -= k;
      if (u.t) {
        const want = k === u.len ? u.s : u.s.slice(0, k);
        if (u.t.data !== want) u.t.data = want;
        if (k) last = u.t;
      } else {
        const on = k > 0;
        if (u.on !== on) {
          u.e.style.visibility = on ? "" : "hidden";
          u.on = on;
        }
        if (on) last = u.e;
      }
      if (k && u.box && u.box.__on === false) {
        for (let b = u.box; b && b !== it.live; b = b.parentNode)
          if (b.__on === false) {
            b.style.visibility = "";
            b.__on = true;
          }
      }
    }
    return last;
  }

  // ------------------------------------------------------------------ styles

  const STYLE = `
:host{
  all:initial;
  --lg-font:"Microsoft YaHei UI","Microsoft YaHei","PingFang SC","HarmonyOS Sans SC","Source Han Sans SC","Noto Sans CJK SC","Segoe UI",system-ui,-apple-system,sans-serif;
  --lg-accent:#0A84FF;
  --lg-accent-soft:rgba(10,132,255,.16);
  --lg-accent-rim:rgba(10,132,255,.42);
  --lg-accent-line:rgba(10,132,255,.72);
  --lg-sel-bg:linear-gradient(155deg,rgba(255,255,255,.18),rgba(255,255,255,.04));
  --lg-sel-rim:linear-gradient(135deg,rgba(255,255,255,.98) 0%,rgba(148,163,184,.24) 48%,rgba(255,255,255,.88) 100%);
  --lg-sel-shadow:0 12px 34px rgba(15,23,42,.10),inset 0 1.5px 2px rgba(255,255,255,.86),inset 0 -1.5px 3px rgba(255,255,255,.42);
  --lg-handle-bg:radial-gradient(circle at 32% 28%,rgba(255,255,255,.98) 0%,rgba(236,242,250,.82) 60%,rgba(203,213,225,.72) 100%);
  --lg-handle-rim:rgba(15,23,42,.26);
  --lg-badge-bg:rgba(255,255,255,.68);
  --lg-badge-fg:#1D1D1F;
  --lg-badge-rim:rgba(255,255,255,.92);
  --lg-badge-border:rgba(15,23,42,.10);
  --lg-guide:rgba(15,23,42,.24);
  --lg-guide-flash:rgba(255,255,255,.92);
  --lg-line:rgba(51,65,85,.56);
  --lg-ruler-bg:rgba(246,248,252,.88);
  --lg-ruler-line:rgba(15,23,42,.13);
  --lg-ruler-tick:rgba(15,23,42,.32);
  --lg-ruler-text:rgba(15,23,42,.56);
  --lg-ruler-sel:rgba(10,132,255,.11);
  --lg-hud-bg:linear-gradient(180deg,rgba(255,255,255,.46) 0%,rgba(242,246,252,.28) 52%,rgba(255,255,255,.36) 100%);
  --lg-hud-fg:#1D1D1F;
  --lg-hud-muted:rgba(29,29,31,.93);
  --lg-hud-rim:linear-gradient(135deg,rgba(255,255,255,.99) 0%,rgba(255,255,255,.26) 44%,rgba(255,255,255,.94) 100%);
  --lg-hud-shadow:0 22px 54px rgba(15,23,42,.16),0 2px 10px rgba(15,23,42,.08),inset 0 1.5px 3px rgba(255,255,255,.92),inset 0 -2px 6px rgba(15,23,42,.10);
  --lg-hud-sep:rgba(15,23,42,.12);
  --lg-hud-btn:rgba(255,255,255,.34);
  --lg-hud-btn-hover:rgba(255,255,255,.68);
  --lg-hud-btn-ring:inset 0 0 0 1px rgba(255,255,255,.48),inset 0 1px 1px rgba(255,255,255,.92);
  --lg-bar-track:rgba(15,23,42,.09);
  --lg-draft-bg:rgba(148,163,184,.16);
  --lg-draft-rim:rgba(255,255,255,.58);
  --lg-ripple:rgba(255,255,255,.85);
  --lg-cur-shadow:drop-shadow(0 2px 4px rgba(15,23,42,.18)) drop-shadow(0 0 .5px rgba(15,23,42,.26));
}
.stage{position:absolute;inset:0;font-family:var(--lg-font);-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
.stage[data-lg-theme="dark"]{
  --lg-accent:#409CFF;
  --lg-accent-soft:rgba(64,156,255,.20);
  --lg-accent-rim:rgba(64,156,255,.46);
  --lg-accent-line:rgba(116,185,255,.76);
  --lg-sel-bg:linear-gradient(155deg,rgba(255,255,255,.10),rgba(255,255,255,.02));
  --lg-sel-rim:linear-gradient(135deg,rgba(255,255,255,.86) 0%,rgba(255,255,255,.14) 48%,rgba(255,255,255,.62) 100%);
  --lg-sel-shadow:0 16px 40px rgba(0,0,0,.48),inset 0 1.5px 4px rgba(255,255,255,.42),inset 0 -2px 8px rgba(255,255,255,.14);
  --lg-handle-bg:radial-gradient(circle at 32% 28%,rgba(255,255,255,.94) 0%,rgba(226,232,240,.54) 60%,rgba(148,163,184,.38) 100%);
  --lg-handle-rim:rgba(255,255,255,.58);
  --lg-badge-bg:rgba(26,30,38,.66);
  --lg-badge-fg:#F5F5F7;
  --lg-badge-rim:rgba(255,255,255,.38);
  --lg-badge-border:rgba(255,255,255,.12);
  --lg-guide:rgba(255,255,255,.24);
  --lg-guide-flash:rgba(255,255,255,.94);
  --lg-line:rgba(226,232,240,.62);
  --lg-ruler-bg:rgba(20,23,29,.84);
  --lg-ruler-line:rgba(255,255,255,.11);
  --lg-ruler-tick:rgba(255,255,255,.26);
  --lg-ruler-text:rgba(255,255,255,.50);
  --lg-ruler-sel:rgba(64,156,255,.18);
  --lg-hud-bg:linear-gradient(180deg,rgba(36,40,48,.42) 0%,rgba(18,20,26,.28) 54%,rgba(34,38,46,.36) 100%);
  --lg-hud-fg:#F5F5F7;
  --lg-hud-muted:rgba(245,245,247,.93);
  --lg-hud-rim:linear-gradient(135deg,rgba(255,255,255,.82) 0%,rgba(255,255,255,.14) 48%,rgba(255,255,255,.56) 100%);
  --lg-hud-shadow:0 24px 60px rgba(0,0,0,.62),0 2px 12px rgba(0,0,0,.36),inset 0 1.5px 4px rgba(255,255,255,.46),inset 0 -2px 8px rgba(0,0,0,.52);
  --lg-hud-sep:rgba(255,255,255,.18);
  --lg-hud-btn:rgba(255,255,255,.08);
  --lg-hud-btn-hover:rgba(255,255,255,.20);
  --lg-hud-btn-ring:inset 0 0 0 1px rgba(255,255,255,.16),inset 0 1px 0 rgba(255,255,255,.32);
  --lg-bar-track:rgba(255,255,255,.14);
  --lg-draft-bg:rgba(255,255,255,.07);
  --lg-draft-rim:rgba(255,255,255,.18);
  --lg-ripple:rgba(255,255,255,.72);
  --lg-cur-shadow:drop-shadow(0 3px 6px rgba(0,0,0,.48)) drop-shadow(0 0 .6px rgba(255,255,255,.26));
}
.stage[data-lg-preset="frosted"]{
  --lg-sel-bg:linear-gradient(155deg,rgba(255,255,255,.40),rgba(255,255,255,.18));
  --lg-hud-bg:linear-gradient(165deg,rgba(255,255,255,.80),rgba(242,245,250,.64));
}
.stage[data-lg-theme="dark"][data-lg-preset="frosted"]{
  --lg-sel-bg:linear-gradient(155deg,rgba(44,48,58,.46),rgba(28,31,38,.28));
  --lg-hud-bg:linear-gradient(165deg,rgba(44,48,58,.78),rgba(26,29,36,.68));
}
*{box-sizing:border-box}
.lg-defs{position:absolute;width:0;height:0;overflow:hidden;pointer-events:none}
.bg{position:absolute;inset:0;opacity:0;transition:opacity .5s ease}
.bg.on{opacity:1}
.layer,.port{position:absolute;overflow:hidden;pointer-events:none}
.layer{inset:0}
.world{position:absolute;left:0;top:0;will-change:transform}
.it{position:absolute;left:0;top:0;transform-origin:0 0;contain:layout style}
.it.settle{transition:transform .32s cubic-bezier(.2,.8,.2,1)}
.r{background-color:var(--lg-draft-bg);box-shadow:inset 0 0 0 .75px var(--lg-draft-rim);contain:layout style paint;transition:background-color .18s ease}
.r.st{background-color:transparent;box-shadow:none}
.r>.f{position:absolute;inset:0;opacity:0;transition:opacity .18s ease}
.r.st>.f{opacity:1}
.m{background-color:var(--lg-draft-bg);box-shadow:inset 0 0 0 .75px var(--lg-draft-rim);overflow:hidden;contain:layout style paint;transition:background-color .18s ease}
.m>.ph{position:absolute;left:50%;top:50%;width:20px;height:20px;transform:translate(-50%,-50%);opacity:.46;transition:opacity .2s}
.m>.md{position:absolute;inset:0;width:100%;height:100%;opacity:0;clip-path:inset(0 0 100% 0);transition:opacity .35s ease,clip-path .6s cubic-bezier(.2,.75,.2,1)}
.m.st{background-color:transparent;box-shadow:none;transition:background-color .3s ease .3s}
.m.st>.ph{opacity:0}
.m.st>.md{opacity:1;clip-path:inset(0 0 0 0)}
.m>.md.swap{animation:swap .45s ease}
@keyframes swap{from{opacity:0;filter:blur(6px)}}
.m>.fr{position:absolute;inset:0;pointer-events:none}
.l svg{position:absolute;left:0;top:0;overflow:visible}
.bd{position:absolute;opacity:0;-webkit-backdrop-filter:saturate(180%) blur(16px);backdrop-filter:saturate(180%) blur(16px);box-shadow:0 1px 0 rgba(0,0,0,.05);pointer-events:none}
.caret{display:inline-block;width:1.5px;height:1.1em;margin-left:1px;margin-right:-2.5px;vertical-align:text-bottom;background:currentColor;animation:blink 1s steps(1) infinite}
@keyframes blink{50%{opacity:0}}
.sa{background-color:var(--lg-accent-soft)!important;border-radius:4px;box-shadow:inset 0 .5px 0 rgba(255,255,255,.45)}
.selections,.badges{position:absolute;inset:0;pointer-events:none;overflow:hidden}
.selections{z-index:2}
.fx-canvas{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:3}
.badges{z-index:4}
.sel-box{position:absolute;left:0;top:0;will-change:transform;contain:layout style paint}
.sel-glass{position:absolute;inset:0;border-radius:inherit;overflow:hidden;clip-path:inset(0 round inherit);background:var(--lg-sel-bg);box-shadow:var(--lg-sel-shadow);pointer-events:none}
.sel-glass::before{content:"";position:absolute;inset:0;border-radius:inherit;padding:1px;background:var(--lg-sel-rim);-webkit-mask:linear-gradient(#fff 0 0) content-box,linear-gradient(#fff 0 0);-webkit-mask-composite:xor;mask-composite:exclude;pointer-events:none}
.sel-glass::after{content:"";position:absolute;inset:0;border-radius:inherit;background:radial-gradient(ellipse 68% 22% at 50% 4%,rgba(255,255,255,.36),transparent 72%),radial-gradient(ellipse 56% 16% at 50% 96%,rgba(255,255,255,.16),transparent 72%);pointer-events:none}
.sel-box.accent .sel-glass{background:linear-gradient(155deg,rgba(10,132,255,.10),rgba(255,255,255,.04));box-shadow:0 8px 26px rgba(10,132,255,.10),inset 0 0 0 .75px var(--lg-accent-rim),inset 0 1px 0 rgba(255,255,255,.65)}
.sel-h{position:absolute;width:7px;height:7px;border-radius:50%;background:var(--lg-handle-bg);border:.75px solid var(--lg-handle-rim);box-shadow:0 1.5px 4px rgba(0,0,0,.18),inset 0 .5px .5px rgba(255,255,255,.95);display:none;z-index:2}
.sel-box.has-h .sel-h{display:block}
.sel-h.tl{top:-3.5px;left:-3.5px}
.sel-h.tr{top:-3.5px;right:-3.5px}
.sel-h.bl{bottom:-3.5px;left:-3.5px}
.sel-h.br{bottom:-3.5px;right:-3.5px}
.badge{position:absolute;left:0;top:0;padding:3px 9px;border-radius:999px;background:var(--lg-badge-bg);color:var(--lg-badge-fg);border:.75px solid var(--lg-badge-border);box-shadow:0 4px 12px rgba(0,0,0,.10),inset 0 1px 0 var(--lg-badge-rim);font:500 11px/14px var(--lg-font);letter-spacing:-.01em;white-space:nowrap;font-variant-numeric:tabular-nums;will-change:transform;contain:layout style paint}
.badge.accent{border-color:var(--lg-accent-rim);color:var(--lg-accent)}
.rulers{position:absolute;inset:0;pointer-events:none;z-index:4}
.ruler{position:absolute;background:var(--lg-ruler-bg);pointer-events:none;will-change:transform;contain:layout style paint}
.ruler canvas{display:block;width:100%;height:100%}
.ruler-top{top:0;left:22px;right:0;height:22px;border-bottom:.75px solid var(--lg-ruler-line)}
.ruler-left{top:22px;left:0;bottom:0;width:22px;border-right:.75px solid var(--lg-ruler-line)}
.ruler-corner{position:absolute;top:0;left:0;width:22px;height:22px;display:grid;place-items:center;background:var(--lg-ruler-bg);border-right:.75px solid var(--lg-ruler-line);border-bottom:.75px solid var(--lg-ruler-line);contain:layout style paint}
.ruler-corner svg{width:8px;height:8px;stroke:var(--lg-ruler-tick);stroke-width:1}
.intro{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%) scale(.90);opacity:0;transition:opacity .42s ease,transform .5s cubic-bezier(.2,.8,.2,1);pointer-events:none}
.intro.on{opacity:1;transform:translate(-50%,-50%) scale(1)}
.intro.gone{opacity:0;transform:translate(-50%,-50%) scale(.92)}
.intro-lens{position:relative;width:84px;height:84px;border-radius:26px;overflow:hidden;clip-path:inset(0 round 26px);display:grid;place-items:center;background:var(--lg-hud-bg);-webkit-backdrop-filter:blur(22px) saturate(185%);backdrop-filter:blur(22px) saturate(185%);box-shadow:var(--lg-hud-shadow)}
.intro-lens::before{content:"";position:absolute;inset:0;border-radius:inherit;padding:1px;background:var(--lg-hud-rim);-webkit-mask:linear-gradient(#fff 0 0) content-box,linear-gradient(#fff 0 0);-webkit-mask-composite:xor;mask-composite:exclude;pointer-events:none}
.intro-lens::after{content:"";position:absolute;inset:0;border-radius:inherit;background:radial-gradient(ellipse 65% 36% at 28% 16%,rgba(255,255,255,.42),transparent 72%);pointer-events:none}
.intro img{display:block;width:48px;height:48px;object-fit:contain;border-radius:12px;filter:drop-shadow(0 2px 6px rgba(15,23,42,.12))}
.intro .mono{width:46px;height:46px;border-radius:13px;background:var(--lg-hud-btn);color:var(--lg-hud-fg);font:600 22px/46px var(--lg-font);text-align:center}
.hud{position:absolute;left:50%;bottom:22px;transform:translate(-50%,20px);opacity:0;max-width:calc(100vw - 24px);display:flex;align-items:center;gap:7px;padding:7px 8px 7px 14px;background:var(--lg-hud-bg);-webkit-backdrop-filter:blur(20px) saturate(190%);backdrop-filter:blur(20px) saturate(190%);color:var(--lg-hud-fg);border-radius:999px;overflow:hidden;clip-path:inset(0 round 999px);box-shadow:var(--lg-hud-shadow);font:600 13.5px/1.25 var(--lg-font);letter-spacing:.005em;pointer-events:auto;transition:opacity .45s ease,transform .5s cubic-bezier(.2,.8,.2,1);white-space:nowrap;user-select:none;z-index:5}
.hud::before{content:"";position:absolute;inset:0;border-radius:inherit;padding:1.1px;background:var(--lg-hud-rim);-webkit-mask:linear-gradient(#fff 0 0) content-box,linear-gradient(#fff 0 0);-webkit-mask-composite:xor;mask-composite:exclude;pointer-events:none}
.hud::after{content:"";position:absolute;inset:0;border-radius:inherit;background:radial-gradient(ellipse 74% 34% at 50% 6%,rgba(255,255,255,.36),transparent 74%),radial-gradient(ellipse 64% 26% at 50% 94%,rgba(255,255,255,.16),transparent 76%);pointer-events:none}
.hud.on{opacity:1;transform:translate(-50%,0)}
.hud .dots{display:flex;align-items:center;flex:0 0 auto;padding-left:2px}
.hud .dots:empty{display:none}
.hud .dots i{display:block;flex:0 0 auto;width:10px;height:10px;margin-left:-3px;border-radius:50%;background:var(--lg-handle-bg);border:.75px solid var(--lg-handle-rim);box-shadow:0 1px 3px rgba(0,0,0,.16),inset 0 .5px .5px rgba(255,255,255,.95);transition:transform .3s ease,opacity .3s ease}
.hud .dots i:first-child{margin-left:0}
.hud .txt,.hud .status{display:flex;align-items:center;gap:7px;flex:0 0 auto;color:var(--lg-hud-fg);font-weight:600;font-size:13.5px;letter-spacing:.01em;font-variant-numeric:tabular-nums}
.hud .txt b{color:var(--lg-hud-fg);font-weight:800}
.hud .sep{width:1px;height:11px;flex:0 0 auto;background:var(--lg-hud-sep)}
.hud .bar{width:56px;height:3.5px;flex:0 0 auto;border-radius:999px;background:var(--lg-bar-track);overflow:hidden}
.hud .bar i{display:block;height:100%;width:0;border-radius:999px;background:linear-gradient(90deg,var(--lg-accent),rgba(120,190,255,.95));transition:width .35s ease}
.hud button{all:unset;position:relative;flex:0 0 auto;cursor:pointer;padding:7px 12px;border-radius:999px;background:var(--lg-hud-btn);box-shadow:var(--lg-hud-btn-ring);color:var(--lg-hud-fg);font:600 12.5px/1 var(--lg-font);transition:background .18s ease,transform .14s cubic-bezier(.2,.8,.2,1),color .18s ease,box-shadow .18s ease}
.hud button:hover{background:var(--lg-hud-btn-hover)}
.hud button:active{transform:scale(.96)}
.hud button.pri{background:var(--lg-accent-soft);color:var(--lg-accent);box-shadow:inset 0 0 0 1px var(--lg-accent-rim),inset 0 1px 0 rgba(255,255,255,.55);font-weight:600}
.hud button.pri:hover{background:rgba(10,132,255,.26)}
.hud button.on{background:linear-gradient(180deg,rgba(64,156,255,.28),rgba(10,132,255,.14));color:var(--lg-accent);box-shadow:inset 0 0 0 1px var(--lg-accent-rim),inset 0 1px 2px rgba(255,255,255,.52),0 2px 10px rgba(10,132,255,.18);font-weight:600}
.hud button[hidden]{display:none}
.hud .x{padding:7px 10px;color:var(--lg-hud-muted)}
.hud button.snd{display:flex;align-items:center;gap:5px;padding:7px 10px}
.hud button.snd.off{color:var(--lg-hud-muted);opacity:.56}
.hud button.snd.tap{box-shadow:inset 0 0 0 1px var(--lg-accent-rim)}
.hud button.rec-btn{display:flex;align-items:center;gap:5px;padding:7px 11px;font-variant-numeric:tabular-nums}
.hud button.rec-btn .rdot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#ef4444;box-shadow:0 0 6px rgba(239,68,68,.55);flex:0 0 auto}
.hud button.rec-btn.recording{background:rgba(239,68,68,.20);color:#dc2626;box-shadow:inset 0 0 0 1px rgba(239,68,68,.55),0 0 12px rgba(239,68,68,.22);font-weight:600}
.stage[data-lg-theme="dark"] .hud button.rec-btn.recording{color:#fca5a5;background:rgba(239,68,68,.28)}
.hud button.rec-btn.recording .rdot{border-radius:2px;animation:recpulse 1.1s ease-in-out infinite}
@keyframes recpulse{50%{opacity:.4;transform:scale(.85)}}
.hud button.rec-opt{padding:7px 10px;font-size:12.5px;color:var(--lg-hud-muted)}
.hud button.rec-opt.on{background:var(--lg-accent-soft);color:var(--lg-accent);box-shadow:inset 0 0 0 1px var(--lg-accent-rim);font-weight:600}
.hud-stage{pointer-events:none !important}
@keyframes hudpulse{50%{box-shadow:inset 0 0 0 1px var(--lg-accent-rim),0 0 0 4px rgba(10,132,255,.18)}}
.hud.hidden{opacity:0 !important;transform:translate(-50%,24px) !important;pointer-events:none !important}
.hud-unhide{all:unset;position:absolute;left:50%;bottom:20px;transform:translate(-50%,14px);opacity:0;pointer-events:none;padding:7px 14px;background:var(--lg-hud-bg);-webkit-backdrop-filter:blur(20px) saturate(190%);backdrop-filter:blur(20px) saturate(190%);color:var(--lg-hud-fg);border-radius:999px;box-shadow:var(--lg-hud-shadow);font:500 11.5px/1 var(--lg-font);cursor:pointer;transition:opacity .3s ease,transform .3s ease,background .18s;z-index:6;user-select:none;box-sizing:border-box}
.hud-unhide::before{content:"";position:absolute;inset:0;border-radius:inherit;padding:1px;background:var(--lg-hud-rim);-webkit-mask:linear-gradient(#fff 0 0) content-box,linear-gradient(#fff 0 0);-webkit-mask-composite:xor;mask-composite:exclude;pointer-events:none}
.hud-unhide:hover{background:var(--lg-hud-btn-hover)}
.hud-unhide.visible{opacity:1;transform:translate(-50%,0);pointer-events:auto}
.hud button.more-btn{padding:7px 11px;font-weight:700;letter-spacing:.06em}
.hud-menu{position:absolute;left:50%;bottom:calc(96px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);width:min(436px,calc(100vw - 24px));max-height:min(640px,76vh);overflow-y:auto;padding:16px 18px;border-radius:22px;background:var(--lg-hud-bg);-webkit-backdrop-filter:blur(26px) saturate(195%);backdrop-filter:blur(26px) saturate(195%);color:var(--lg-hud-fg);box-shadow:var(--lg-hud-shadow);font:500 13px/1.5 var(--lg-font);pointer-events:auto;z-index:6;display:flex;flex-direction:column;gap:13px;box-sizing:border-box}
.hud-menu[hidden]{display:none}
.hud-menu::before{content:"";position:absolute;inset:0;border-radius:inherit;padding:1px;background:var(--lg-hud-rim);-webkit-mask:linear-gradient(#fff 0 0) content-box,linear-gradient(#fff 0 0);-webkit-mask-composite:xor;mask-composite:exclude;pointer-events:none}
.hm-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;position:relative;z-index:1}
.hm-lbl{font-size:13px;font-weight:700;color:var(--lg-hud-muted);white-space:nowrap}
.hm-pills{display:flex;align-items:center;gap:7px;flex-wrap:wrap;justify-content:flex-end}
.hm-pills button{all:unset;cursor:pointer;padding:6px 10px;border-radius:999px;background:var(--lg-hud-btn);box-shadow:var(--lg-hud-btn-ring);color:var(--lg-hud-fg);font:600 12.5px/1.25 var(--lg-font);transition:background .16s ease,color .16s ease,transform .12s ease;display:inline-flex;align-items:center;gap:5px}
.hm-pills button:hover{background:var(--lg-hud-btn-hover)}
.hm-pills button:active{transform:scale(.96)}
.hm-pills button.on{background:var(--lg-accent-soft);color:var(--lg-accent);box-shadow:inset 0 0 0 1px var(--lg-accent-rim);font-weight:600}
.hm-pills button.off{color:var(--lg-hud-muted);opacity:.85}
.hm-pack-row{flex-direction:column;align-items:stretch;gap:10px}
.hm-pills[data-list="pack"]{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;width:100%;justify-content:stretch}
.hm-pills[data-list="pack"] button{justify-content:center;padding:7px 6px}
.hm-pills [data-a="saved-sound"],.hm-pills [data-a="saved-skin"]{display:block;text-align:center;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.hm-pills [data-a="saved-sound"].hm-nm-m,.hm-pills [data-a="saved-skin"].hm-nm-m{font-size:12.5px}
.hm-pills [data-a="saved-sound"].hm-nm-l,.hm-pills [data-a="saved-skin"].hm-nm-l{font-size:12px;letter-spacing:-.01em}
.hm-pills[data-list="cstyle"],.hm-pills[data-list="screen"]{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;width:100%;justify-content:stretch}
.hm-pills[data-list="cstyle"] button,.hm-pills[data-list="screen"] button{justify-content:center;padding:7px 6px}
.hm-pills[data-list="pack"].has-extra,.hm-pills[data-list="cstyle"].has-extra{max-height:72px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:none;-ms-overflow-style:none;padding-right:2px}
.hm-pills[data-list="pack"].has-extra::-webkit-scrollbar,.hm-pills[data-list="cstyle"].has-extra::-webkit-scrollbar{display:none}
.hm-pills[data-list="pack"].has-extra::-webkit-scrollbar-thumb,.hm-pills[data-list="cstyle"].has-extra::-webkit-scrollbar-thumb{background:var(--lg-hud-btn-hover);border-radius:999px}
.hm-pills[data-list="pack"].has-extra::-webkit-scrollbar-track,.hm-pills[data-list="cstyle"].has-extra::-webkit-scrollbar-track{background:transparent}
.hud-menu{scrollbar-width:none;-ms-overflow-style:none}
.hud-menu::-webkit-scrollbar{display:none}
.hm-hide-link{all:unset;position:absolute;right:0;top:-1px;cursor:pointer;color:var(--lg-hud-muted);font:600 12.5px/1.4 var(--lg-font);padding:3px 6px;border-radius:999px;opacity:.9}
.hm-hide-link:hover{color:var(--lg-hud-fg);background:var(--lg-hud-btn)}
.hm-tabs{display:grid;grid-template-columns:1fr 1fr;gap:4px;padding:3px;border-radius:999px;background:var(--lg-hud-btn);position:relative;z-index:1}
.hm-tabs button{all:unset;cursor:pointer;text-align:center;padding:6px 10px;border-radius:999px;font:700 13px/1.25 var(--lg-font);color:var(--lg-hud-muted);transition:background .16s ease,color .16s ease}
.hm-tabs button.on{background:var(--lg-accent-soft);color:var(--lg-accent);box-shadow:inset 0 0 0 1px var(--lg-accent-rim)}
.hm-pane{display:flex;flex-direction:column;gap:14px;position:relative;z-index:1}
.hm-pane[hidden]{display:none}
.hm-card{display:flex;flex-direction:column;gap:14px;padding:14px 16px;border-radius:15px;background:var(--lg-hud-btn);box-shadow:var(--lg-hud-btn-ring);position:relative;z-index:1}
.hm-sliders{display:grid;grid-template-columns:1fr 1fr;gap:14px 18px;width:100%;align-items:center}
.hm-sliders.hm-single{grid-template-columns:1fr}
.hm-slider-lbl{display:flex;flex-direction:column;align-items:stretch;gap:7px;min-width:0;font-size:13px;font-weight:600;color:var(--lg-hud-muted)}
.hm-sl-head{display:flex;align-items:center;justify-content:space-between;gap:6px;white-space:nowrap}
.hm-sl-head b{color:var(--lg-hud-fg);font-variant-numeric:tabular-nums;font-weight:700;font-size:13px;min-width:34px;text-align:right;padding:1px 6px;border-radius:999px;background:var(--lg-hud-btn)}
.hm-slider-lbl input[type=range]{-webkit-appearance:none;appearance:none;width:100%;height:5px;margin:0;border-radius:999px;background:linear-gradient(90deg,var(--lg-accent) 0%,var(--lg-accent) var(--pct,50%),rgba(120,120,128,.24) var(--pct,50%),rgba(120,120,128,.24) 100%);outline:none;cursor:pointer;transition:filter .15s ease}
.hm-slider-lbl input[type=range]:hover{filter:brightness(1.06)}
.hm-slider-lbl input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:15px;height:15px;border-radius:50%;background:linear-gradient(180deg,#ffffff 0%,#f1f5f9 100%);border:1px solid rgba(15,23,42,.12);box-shadow:0 1.5px 5px rgba(0,0,0,.26),inset 0 1px 0 rgba(255,255,255,.95);cursor:pointer;transition:transform .14s cubic-bezier(.2,.8,.2,1),box-shadow .14s ease}
.hm-slider-lbl input[type=range]::-webkit-slider-thumb:hover{transform:scale(1.14);box-shadow:0 2px 7px rgba(10,132,255,.34),0 0 0 2px rgba(10,132,255,.18)}
.hm-slider-lbl input[type=range]::-webkit-slider-thumb:active{transform:scale(1.04)}
.hm-pack-note{font-size:12.5px;font-weight:600;color:var(--lg-hud-muted);line-height:1.35;margin-top:-2px}
.hm-saved-groups{display:flex;flex-direction:column;gap:8px;position:relative;z-index:1}
.hm-saved-group{display:flex;flex-direction:column;gap:6px;padding:8px 10px 9px;border-radius:13px;background:var(--lg-hud-btn);box-shadow:var(--lg-hud-btn-ring)}
.hm-saved-cap{font-size:12.5px;font-weight:700;color:var(--lg-hud-fg)}
.hm-saved-list{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;position:relative;z-index:1;max-height:74px;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:none;-ms-overflow-style:none;padding-right:2px}
.hm-saved-list::-webkit-scrollbar{display:none}
.hm-saved-chip{display:flex;align-items:center;gap:4px;width:100%;box-sizing:border-box;padding:4px 6px 4px 8px;border-radius:999px;background:var(--lg-hud-btn);box-shadow:var(--lg-hud-btn-ring);color:var(--lg-hud-fg);font:600 12.5px/1.2 var(--lg-font);max-width:100%;min-width:0}
.hm-saved-chip.on{background:var(--lg-accent-soft);color:var(--lg-accent);box-shadow:inset 0 0 0 1px var(--lg-accent-rim);font-weight:600}
.hm-saved-chip button{all:unset;cursor:pointer;display:inline-flex;align-items:center;padding:1px 2px;opacity:.9}
.hm-saved-chip button:hover{opacity:1}
.hm-saved-chip .hm-del{margin-left:2px;font-size:13px;line-height:1;opacity:.85}
.hm-saved-chip .hm-del:hover{opacity:1;color:#ef4444}
.hm-saved-chip button[data-a="saved-skin"],.hm-saved-chip button[data-a="saved-sound"]{display:block;flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:center}
@media (max-width:720px){
  .hud{bottom:max(12px,env(safe-area-inset-bottom,12px));gap:5px;padding:6px 8px 6px 11px;font-size:11.5px;max-width:calc(100vw - 16px)}
  .hud .bar,.hud .dots{display:none}
  .hud button{padding:7px 9px;font-size:11.5px}
  .hud .x{padding:7px 8px}
  .hud-menu{bottom:calc(84px + env(safe-area-inset-bottom,12px));width:min(420px,calc(100vw - 16px));padding:12px 14px}
  .hm-row{flex-direction:column;align-items:stretch;gap:6px}
  .hm-pills{display:grid;grid-template-columns:repeat(auto-fit,minmax(82px,1fr));width:100%;gap:5px;justify-content:stretch}
  .hm-pills button{justify-content:center;padding:6px 6px}
}
`;

  // -------------------------------------------------------------------- env

  function detectEnv() {
    const se = document.scrollingElement || document.documentElement;
    let scroller = se;
    let isRoot = true;
    if (se.scrollHeight <= innerHeight + 80) {
      let best = null;
      let bestArea = 0;
      const all = document.body ? document.body.getElementsByTagName("*") : [];
      for (let i = 0; i < all.length && i < 20000; i++) {
        const el = all[i];
        if (el.scrollHeight <= el.clientHeight + 40 || el.clientHeight < innerHeight * 0.4) continue;
        const oy = getComputedStyle(el).overflowY;
        if (!/(auto|scroll|overlay)/.test(oy)) continue;
        const r = el.getBoundingClientRect();
        const area = r.width * r.height;
        if (area > bestArea && r.width > innerWidth * 0.35) {
          best = el;
          bestArea = area;
        }
      }
      if (best) {
        scroller = best;
        isRoot = false;
      }
    } else {
      // 部分 SPA（如 dashboard）body 略超视口但真正长列表在内嵌容器中
      const all = document.body ? document.body.getElementsByTagName("*") : [];
      let best = null;
      let bestScore = se.scrollHeight * 1.4;
      for (let i = 0; i < all.length && i < 12000; i++) {
        const el = all[i];
        if (el.scrollHeight <= bestScore || el.clientHeight < innerHeight * 0.5) continue;
        const oy = getComputedStyle(el).overflowY;
        if (!/(auto|scroll|overlay)/.test(oy)) continue;
        const r = el.getBoundingClientRect();
        if (r.width > innerWidth * 0.45) {
          best = el;
          bestScore = el.scrollHeight;
        }
      }
      if (best) {
        scroller = best;
        isRoot = false;
      }
    }
    const env = {
      scroller,
      isRoot,
      host: null,
      pageBg: pageBackground(),
      geom() {
        if (isRoot) {
          return {
            ox: 0,
            oy: 0,
            sx: window.scrollX,
            sy: window.scrollY,
            vw: document.documentElement.clientWidth,
            vh: window.innerHeight,
          };
        }
        const r = scroller.getBoundingClientRect();
        return {
          ox: r.left + scroller.clientLeft,
          oy: r.top + scroller.clientTop,
          sx: scroller.scrollLeft,
          sy: scroller.scrollTop,
          vw: scroller.clientWidth,
          vh: scroller.clientHeight,
        };
      },
      scrollHeight: () => (isRoot ? Math.max(se.scrollHeight, document.body ? document.body.scrollHeight : 0) : scroller.scrollHeight),
      scrollWidth: () => (isRoot ? se.scrollWidth : scroller.scrollWidth),
      scrollTo(y, x) {
        const opts = { top: y, behavior: "instant" };
        if (x != null) opts.left = x;
        if (isRoot) window.scrollTo(opts);
        else scroller.scrollTo(opts);
      },
      scrollBy(dy) {
        if (isRoot) window.scrollBy({ top: dy, behavior: "instant" });
        else scroller.scrollBy({ top: dy, behavior: "instant" });
      },
    };
    return env;
  }

  function drawRipple(ctx, rx, ry, rad, alpha, dark) {
    if (rad <= 0.5 || alpha <= 0.01) return;
    if (dark) {
      ctx.globalAlpha = alpha * 0.92;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.86)";
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(rx, ry, rad, 0, Math.PI * 2);
      ctx.stroke();

      if (rad > 3) {
        ctx.globalAlpha = alpha * 0.55;
        ctx.strokeStyle = "rgba(125, 211, 252, 0.72)";
        ctx.lineWidth = 1.05;
        ctx.beginPath();
        ctx.arc(rx, ry, rad - 1.8, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else {
      ctx.globalAlpha = alpha * 0.88;
      ctx.strokeStyle = "rgba(15, 23, 42, 0.36)";
      ctx.lineWidth = 1.85;
      ctx.beginPath();
      ctx.arc(rx, ry, rad, 0, Math.PI * 2);
      ctx.stroke();

      ctx.globalAlpha = alpha * 0.45;
      ctx.strokeStyle = "rgba(10, 132, 255, 0.44)";
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.arc(rx, ry, rad + 1.2, 0, Math.PI * 2);
      ctx.stroke();

      if (rad > 3) {
        ctx.globalAlpha = alpha * 0.95;
        ctx.strokeStyle = "rgba(255, 255, 255, 0.94)";
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.arc(rx, ry, rad - 1.6, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }

  // ------------------------------------------------------------------- view

  class View {
    constructor(env) {
      this.env = env;
      this.frozen = null;
      // (<swarm-rebuild> is the old host tag; an instance orphaned by an extension update can leave one behind)
      for (const old of document.querySelectorAll("swarm-rebuild, [data-swarm-rebuild], [data-swarm-hud]")) old.remove();
      // 画面与控制栏分离为独立双宿主：this.host 只渲染场景层（供 Element Capture 纯净录屏排除按钮），
      // this.hudHost 独立渲染液态玻璃控制栏（用户屏幕始终可见并可自由操作）。
      const host = document.createElement("div");
      host.setAttribute("data-swarm-rebuild", "");
      host.style.cssText =
        "all:initial !important;position:fixed !important;inset:0 !important;z-index:2147483646 !important;display:block !important;pointer-events:none !important;isolation:isolate !important;contain:strict !important;opacity:1;transition:opacity .6s ease;";
      env.host = host;
      this.host = host;
      const root = host.attachShadow({ mode: "closed" });
      this.root = root;
      setMarkup(root, `<style>${STYLE}</style>
<svg class="lg-defs" aria-hidden="true"></svg>
<div class="stage">
<div class="bg"></div>
<div class="layer under"></div>
<div class="port"><div class="world"></div></div>
<div class="layer over"></div>
<div class="intro"></div>
<div class="selections"></div>
<canvas class="fx-canvas"></canvas>
<div class="badges"></div>
<div class="rulers" style="display:none">
  <div class="ruler ruler-top"><canvas></canvas></div>
  <div class="ruler ruler-left"><canvas></canvas></div>
  <div class="ruler-corner"><svg viewBox="0 0 8 8"><path d="M4 1V7M1 4H7"/></svg></div>
</div>
</div>`);

      const hudHost = document.createElement("div");
      hudHost.setAttribute("data-swarm-hud", "");
      hudHost.style.cssText =
        "all:initial !important;position:fixed !important;inset:0 !important;z-index:2147483647 !important;display:block !important;pointer-events:none !important;contain:layout style !important;opacity:1;transition:opacity .6s ease;";
      this.hudHost = hudHost;
      const hudRoot = hudHost.attachShadow({ mode: "closed" });
      this.hudRoot = hudRoot;
      setMarkup(hudRoot, `<style>${STYLE}</style>
<svg class="lg-defs" aria-hidden="true"></svg>
<div class="stage hud-stage">
<div class="hud-menu notranslate" translate="no" hidden>
  <div class="hm-tabs">
    <button data-a="tab" data-v="basic" class="on">常用控制</button>
    <button data-a="tab" data-v="adv">高级功能</button>
  </div>
  <div class="hm-pane" data-pane="basic">
    <div class="hm-row hm-pack-row">
      <span class="hm-lbl">音频风格</span>
      <div class="hm-pills" data-list="pack">
        <button data-a="pack" data-v="groove">动感律动</button>
        <button data-a="pack" data-v="upstream">原版空灵</button>
        <button data-a="pack" data-v="lofi">深夜暖琴</button>
        <button data-a="pack" data-v="星云漫步">星云漫步</button>
        <button data-a="pack" data-v="天际和鸣">天际和鸣</button>
        <button data-a="pack" data-v="原野追逐">原野追逐</button>
      </div>
    </div>
    <div class="hm-row">
      <span class="hm-lbl">声音开关</span>
      <div class="hm-pills">
        <button data-a="music" class="snd"></button>
        <button data-a="typing" class="snd"></button>
      </div>
    </div>
    <div class="hm-card">
      <div class="hm-sliders">
        <label class="hm-slider-lbl"><span class="hm-sl-head"><span>音乐音量</span><b data-a="mvol-val">85%</b></span><input type="range" min="0" max="100" step="1" data-a="mvol" value="85" /></label>
        <label class="hm-slider-lbl"><span class="hm-sl-head"><span>打字音量</span><b data-a="tvol-val">95%</b></span><input type="range" min="0" max="100" step="1" data-a="tvol" value="95" /></label>
      </div>
      <div class="hm-sliders">
        <label class="hm-slider-lbl"><span class="hm-sl-head"><span>最少游标</span><b data-a="cmin-val">4</b></span><input type="range" min="1" max="120" step="1" data-a="cmin" value="4" /></label>
        <label class="hm-slider-lbl"><span class="hm-sl-head"><span>最多游标</span><b data-a="cmax-val">24</b></span><input type="range" min="1" max="120" step="1" data-a="cmax" value="24" /></label>
      </div>
      <div class="hm-sliders">
        <label class="hm-slider-lbl"><span class="hm-sl-head"><span>光标大小</span><b data-a="cscale-val">1.2×</b></span><input type="range" min="70" max="200" step="5" data-a="cscale" value="120" /></label>
        <label class="hm-slider-lbl"><span class="hm-sl-head"><span>重塑倍速</span><b data-a="speed-val">0.5×</b></span><input type="range" min="0.1" max="5" step="0.01" data-a="speed" value="0.5" /></label>
      </div>
    </div>
    <div class="hm-row">
      <span class="hm-lbl">光标外形</span>
      <div class="hm-pills" data-list="cstyle">
        <button data-a="cstyle" data-v="crystal">水晶</button>
        <button data-a="cstyle" data-v="classic-glass">黑曜</button>
        <button data-a="cstyle" data-v="vision">圆环</button>
        <button data-a="cstyle" data-v="sky-glass">冰蓝</button>
        <button data-a="cstyle" data-v="rainbow">炫彩</button>
        <button data-a="cstyle" data-v="gold-glass">流金</button>
      </div>
    </div>
    <div class="hm-row">
      <span class="hm-lbl">画面与录屏</span>
      <button data-a="hide" class="hm-hide-link" title="隐藏控制栏 (H)">隐藏栏</button>
      <div class="hm-pills" data-list="screen">
        <button data-a="ripples" class="on" title="点击与元素落位时显示圆形液态玻璃波纹">点击波纹</button>
        <button data-a="pen-cursor" class="on" title="绘制线条/路径时显示钢笔光标图标">钢笔</button>
        <button data-a="cross-cursor" class="on" title="框选/测距时显示十字准星光标图标">准星</button>
        <button data-a="skip-intro" title="跳过开场围绕网站图标旋转动画，直接建站">跳过开场</button>
        <button data-a="rec-scroll" class="on" title="录屏时自动向下滚动直至整页重构完成并自动结束录制">录屏滚动</button>
        <button data-a="rec-hud" class="rec-opt">成片无栏</button>
      </div>
    </div>
  </div>
  <div class="hm-pane" data-pane="adv" hidden>
    <div class="hm-row">
      <span class="hm-lbl">皮肤/音效包</span>
      <div class="hm-pills">
        <button data-a="import-pack" title="导入符合官方标准 JSON Schema 或 W3C SVG 标准的游标/音效包，并持久化保存在本地">导入 JSON/SVG</button>
        <button data-a="sample-pack" title="下载标准 JSON 皮肤/音效包示例模板">示例模板</button>
        <button data-a="clear-pack" title="清除已保存的自定义皮肤/音效包并恢复内置样式">清空已存</button>
      </div>
      <input type="file" data-a="pack-file" accept=".json,.svg,application/json,image/svg+xml" hidden />
    </div>
    <div class="hm-saved-groups" data-a="saved-packs"></div>
    <div class="hm-pack-note" data-a="pack-status">导入的 SVG 光标皮肤与 JSON 音效包会自动持久化保存在本地数据中</div>
  </div>
</div>
<div class="hud notranslate" translate="no">
  <div class="dots"></div>
  <div class="txt"><span class="status">正在扫描页面…</span></div>
  <div class="bar"><i></i></div>
  <button data-a="tour" title="重塑时自动向下滚动页面">滚动</button>
  <button data-a="replay" title="立即重新开始液态玻璃重塑">重构</button>
  <button data-a="rec" class="rec-btn" title="开始/停止录制高清视频 (R)"><i class="rdot"></i><span>录制</span></button>
  <button data-a="live" class="pri" hidden title="平滑恢复为真实可交互网页">返回页面</button>
  <button data-a="more" class="more-btn" title="展开音效、光标外形、倍速与高级设置">⋯</button>
  <button data-a="close" class="x" title="退出 (Esc)">✕</button>
</div>
<button class="hud-unhide notranslate" translate="no" title="显示控制栏 (H)">显示控制栏</button>
</div>`);

      const $ = (s) => root.querySelector(s);
      const $h = (s) => hudRoot.querySelector(s);
      this.lgDefs = $(".lg-defs");
      this.stage = $(".stage");
      this.bg = $(".bg");
      this.under = $(".under");
      this.over = $(".over");
      this.port = $(".port");
      this.world = $(".world");
      this.intro = $(".intro");
      this.selections = $(".selections");
      this.fxCanvas = $(".fx-canvas");
      this.fxCtx = this.fxCanvas.getContext("2d");
      this.badges = $(".badges");
      this.rulers = $(".rulers");
      this._rulerTop = $(".ruler-top");
      this._rulerLeft = $(".ruler-left");
      this._rulerCorner = $(".ruler-corner");
      this._rulerTopCanvas = this._rulerTop.firstChild;
      this._rulerLeftCanvas = this._rulerLeft.firstChild;
      this._rulerTopCtx = this._rulerTopCanvas.getContext("2d");
      this._rulerLeftCtx = this._rulerLeftCanvas.getContext("2d");
      this.hudLgDefs = $h(".lg-defs");
      this.hudStage = $h(".hud-stage");
      this.hud = $h(".hud");
      this.hudMenu = $h(".hud-menu");
      this.unhideBtn = $h(".hud-unhide");
      this.status = $h(".status");
      this.barFill = $h(".bar i");
      this.dots = $h(".dots");
      this._dpr = Math.max(1, Math.min(1.5, window.devicePixelRatio || 1));
      this.cursorAtlas = LG && typeof LG.createCursorAtlas === "function" ? LG.createCursorAtlas(this._dpr, "crystal") : null;
      this._selPool = [];
      this._badgePool = [];
      this._ripples = [];
      this._rulersVis = false;
      this._lastRt = -1;
      this._rulerDirtyKey = "";

      const pb = env.pageBg;
      this.bg.style.backgroundColor = pb.color;
      const rgba = parseCssColor(pb.color);
      const lum = (0.2126 * rgba.r + 0.7152 * rgba.g + 0.0722 * rgba.b) / 255;
      this._pageDark = lum < 0.45;
      let initCfg = window.__swarmGlassConfig;
      if (!initCfg) {
        try {
          const raw = localStorage.getItem("swarm_glass_config");
          if (raw) initCfg = JSON.parse(raw);
        } catch (_) {}
      }
      this.applyGlassConfig(initCfg || {});
      if (pb.image && pb.image !== "none") {
        this.bg.style.backgroundImage = pb.image;
        this.bg.style.backgroundSize = pb.size;
        this.bg.style.backgroundPosition = pb.position;
        this.bg.style.backgroundRepeat = pb.repeat;
      }
      this.makeIntroLogo();
      if (window.__swarmBootMode) document.documentElement.append(host);
      else document.documentElement.append(host, hudHost);
      this.measure();
    }

    applyGlassConfig(rawCfg) {
      const cfg = LG ? LG.sanitizeConfig(rawCfg) : { preset: "clear", theme: "auto", cursorStyle: "crystal", soundPack: "groove", musicVol: 0.85, typingVol: 0.95, refraction: true, dispersion: true, showRulers: true, recordShowHud: false };
      this.glassConfig = cfg;
      this.theme = cfg.theme === "auto" ? (this._pageDark ? "dark" : "light") : cfg.theme;
      this.stage.setAttribute("data-lg-theme", this.theme);
      this.stage.setAttribute("data-lg-preset", cfg.preset);
      this.stage.setAttribute("data-lg-refract", cfg.refraction ? "1" : "0");
      if (this.hudStage) {
        this.hudStage.setAttribute("data-lg-theme", this.theme);
        this.hudStage.setAttribute("data-lg-preset", cfg.preset);
        this.hudStage.setAttribute("data-lg-refract", cfg.refraction ? "1" : "0");
      }
      if (LG) {
        const cs = cfg.cursorStyle || "crystal";
        const customSvg = typeof LG.resolveCustomSvg === "function" ? LG.resolveCustomSvg(cfg) : "";
        if (
          typeof LG.createCursorAtlas === "function" &&
          (!this.cursorAtlas || this.cursorAtlas.dpr !== this._dpr || this.cursorAtlas.cursorStyle !== cs || (cs === "custom" && this.cursorAtlas.customSvg !== customSvg))
        ) {
          this.cursorAtlas = LG.createCursorAtlas(this._dpr, cs, customSvg);
        }
      }
      this._rulerDirtyKey = "";
      this._lastRt = -1;
    }

    makeIntroLogo() {
      const links = [
        ...document.querySelectorAll(
          'link[rel~="icon"], link[rel="apple-touch-icon"], link[rel="apple-touch-icon-precomposed"], link[rel="shortcut icon"]'
        ),
      ];
      const sized = links
        .map((l) => {
          const href = l.href;
          const rel = (l.rel || "").toLowerCase();
          const type = (l.type || "").toLowerCase();
          const rawSize = parseInt((l.getAttribute("sizes") || "0").split("x")[0], 10);
          const score =
            type.includes("svg") || /\.svg(\?|$)/i.test(href)
              ? 256
              : rawSize || (rel.includes("apple") ? 180 : 64);
          return { href, s: score };
        })
        .filter((l) => l.href)
        .sort((a, b) => b.s - a.s);
      const candidates = [];
      for (const item of sized) if (!candidates.includes(item.href)) candidates.push(item.href);
      if (/^https?:$/i.test(location.protocol)) {
        const fallbackIco = location.origin + "/favicon.ico";
        if (!candidates.includes(fallbackIco)) candidates.push(fallbackIco);
      }

      const label = (document.title || location.hostname || "?").replace(/^www\./, "").trim();
      const wrap = document.createElement("div");
      wrap.className = "intro-lens";
      const mono = () => {
        wrap.innerHTML = "";
        const d = document.createElement("div");
        d.className = "mono";
        d.textContent = (label[0] || "?").toUpperCase();
        wrap.appendChild(d);
      };
      if (!candidates.length) {
        mono();
        this.intro.appendChild(wrap);
        return;
      }

      const img = document.createElement("img");
      img.alt = "";
      let idx = 0;
      const tryNext = () => {
        if (idx >= candidates.length) {
          mono();
          return;
        }
        img.src = candidates[idx++];
      };
      img.onerror = tryNext;
      tryNext();
      wrap.appendChild(img);
      this.intro.appendChild(wrap);
    }

    measure() {
      this._vpCache = null;
      this.W = innerWidth;
      this.H = innerHeight;
      this._dpr = Math.max(1, Math.min(1.5, window.devicePixelRatio || 1));
      if (this.fxCanvas) {
        const pw = Math.max(1, Math.round(this.W * this._dpr));
        const ph = Math.max(1, Math.round(this.H * this._dpr));
        if (this.fxCanvas.width !== pw || this.fxCanvas.height !== ph) {
          this.fxCanvas.width = pw;
          this.fxCanvas.height = ph;
        }
      }
      const cs = (this.glassConfig && this.glassConfig.cursorStyle) || "crystal";
      const customSvg = LG && typeof LG.resolveCustomSvg === "function" ? LG.resolveCustomSvg(this.glassConfig) : "";
      if (!this.cursorAtlas || this.cursorAtlas.dpr !== this._dpr || this.cursorAtlas.cursorStyle !== cs || (cs === "custom" && this.cursorAtlas.customSvg !== customSvg)) {
        if (LG && typeof LG.createCursorAtlas === "function") this.cursorAtlas = LG.createCursorAtlas(this._dpr, cs, customSvg);
      }
      this._rulerDirtyKey = "";
      this.g = this.env.geom();
      const g = this.g;
      this.port.style.left = g.ox + "px";
      this.port.style.top = g.oy + "px";
      this.port.style.width = g.vw + "px";
      this.port.style.height = g.vh + "px";
    }

    get vp() {
      if (this.frozen) return this.frozen;
      if (this._vpCache) return this._vpCache;
      const g = this.env.geom();
      return (this._vpCache = { ...g, ox: this.g.ox, oy: this.g.oy });
    }

    syncWorld() {
      const vp = this.vp;
      const tf = `translate3d(${-vp.sx}px,${-vp.sy}px,0)`;
      if (this._wTf !== tf) {
        this._wTf = tf;
        this.world.style.transform = tf;
      }
    }

    mount(model) {
      this.world.style.width = model.docW + "px";
      this.world.style.height = model.docH + "px";
      const by = { world: [], under: [], over: [] };
      for (const it of model.items) by[it.layer].push(it);
      if (model.portKey != null) {
        // inner scroller: its scrolling content sits at the scroller's own place in
        // the stacking order (above its dialog/panel background, below later UI)
        const screen = [...by.under, ...by.over].sort((a, b) => a.key - b.key);
        const frag = document.createDocumentFragment();
        let placed = false;
        for (const it of screen) {
          if (!placed && it.key > model.portKey) {
            frag.appendChild(this.port);
            placed = true;
          }
          frag.appendChild(this.makeNode(it));
        }
        if (!placed) frag.appendChild(this.port);
        this.over.appendChild(frag);
        const wl = by.world.sort((a, b) => a.key - b.key);
        const wf = document.createDocumentFragment();
        for (const it of wl) wf.appendChild(this.makeNode(it));
        this.world.appendChild(wf);
      } else
        for (const layer of ["under", "world", "over"]) {
          const list = by[layer].sort((a, b) => a.key - b.key);
          const frag = document.createDocumentFragment();
          for (const it of list) frag.appendChild(this.makeNode(it));
          (layer === "world" ? this.world : this[layer]).appendChild(frag);
        }
      this.backdrops = (model.backdrops || []).map((b) => {
        const d = document.createElement("div");
        d.className = "bd";
        const rgba = parseCssColor(b.color);
        d.setAttribute("style", `left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px;background:rgba(${rgba.r},${rgba.g},${rgba.b},.82);`);
        this.over.insertBefore(d, this.over.firstChild);
        return d;
      });
      this.bdStart = this.env.geom().sy;
      if (WASM && typeof WASM.clearRipples === "function") WASM.clearRipples();
      if (model.items && activeDirty) for (const it of model.items) activeDirty.add(it);
    }

    makeNode(it) {
      const n = document.createElement("div");
      n.style.display = "none";
      it.node = n;
      if (it.kind === "rect") {
        n.className = "it r";
        const f = document.createElement("div");
        f.className = "f";
        n.appendChild(f);
      } else if (it.kind === "image") {
        n.className = "it m";
        setMarkup(n, IMG_ICON);
      } else if (it.kind === "text") {
        n.className = "it t";
        prepText(it);
      } else if (it.kind === "line") {
        n.className = "it l";
        setMarkup(n, '<svg width="1" height="1"><path fill="none"/></svg>');
      }
      if (it.op < 0.999) n.style.opacity = it.op;
      if (it.blend) n.style.mixBlendMode = it.blend;
      return n;
    }

    renderItem(it) {
      const tw = it.twinOf;
      if (tw && it._tv !== tw.v) {
        it._tv = tw.v;
        it.vis = tw.vis;
        it.shown = tw.total ? Math.round((tw.shown / tw.total) * it.total) : it.total;
        it.dx = tw.dx;
        it.dy = tw.dy;
        it.scale = tw.scale;
        it.done = tw.done;
        it.v++;
      }
      if (it.rv === it.v) return;
      it.rv = it.v;
      const n = it.node;
      if (!it.vis) {
        if (n.style.display !== "none") n.style.display = "none";
        return;
      }
      if (n.style.display === "none") n.style.display = "";
      if (it.settle) {
        it.settle = false;
        n.classList.add("settle");
        clearTimeout(n._st);
        n._st = setTimeout(() => n.classList.remove("settle"), 340);
      }
      if (it.kind === "line") {
        const ltf = `translate3d(${f1(it.dx)}px,${f1(it.dy)}px,0)`;
        if (n._tf !== ltf) {
          n._tf = ltf;
          n.style.transform = ltf;
        }
        const pts = it.pts.slice(0, it.placed);
        const d = pts.map((p, i) => `${i ? "L" : "M"}${p.x} ${p.y}`).join(" ") + (it.shut ? " Z" : "");
        const path = n.firstChild.firstChild;
        path.setAttribute("d", d);
        path.setAttribute("stroke", it.stroke);
        path.setAttribute("stroke-width", it.sw);
        path.setAttribute("stroke-linecap", "square");
        if (it.dash) path.setAttribute("stroke-dasharray", it.dash);
        return;
      }
      const w = Math.max(0, Math.round(it.draw ? it.draw.w : it.w));
      const h = Math.max(0, Math.round(it.draw ? it.draw.h : it.h));
      const tx = f1(it.x + it.dx);
      const ty = f1(it.y + it.dy);
      const tf = it.scale !== 1 ? `translate3d(${tx}px,${ty}px,0) scale(${it.scale})` : `translate3d(${tx}px,${ty}px,0)`;
      if (n._tf !== tf) {
        n._tf = tf;
        n.style.transform = tf;
      }
      if (n._w !== w) {
        n._w = w;
        n.style.width = w + "px";
      }
      if (n._h !== h) {
        n._h = h;
        n.style.height = h + "px";
      }
      const c = it.clip;
      const clipStr =
        it.done && c ? `inset(${Math.max(0, c.t - it.y)}px ${Math.max(0, it.x + it.w - c.r)}px ${Math.max(0, it.y + it.h - c.b)}px ${Math.max(0, c.l - it.x)}px)` : "";
      if (n._clip !== clipStr) {
        n._clip = clipStr;
        n.style.clipPath = clipStr;
      }

      if (it.kind === "rect") {
        const css = it.mode === "master" ? it.copyOf.css : it.css;
        if (n._css !== css) {
          n.firstChild.setAttribute("style", css);
          n._css = css;
        }
        const stBool = !!it.styled;
        if (n._stBool !== stBool) {
          n._stBool = stBool;
          n.classList.toggle("st", stBool);
        }
        const rad = stBool ? (it.mode === "master" ? it.copyOf.radius : it.radius) : `${Math.min(6, Math.min(w, h) * 0.25)}px`;
        if (n._rad !== rad) {
          n._rad = rad;
          n.style.borderRadius = rad;
        }
      } else if (it.kind === "image") {
        const src = it.mode === "master" ? it.copyOf : it;
        if (n._src !== src) {
          const old = n.querySelector(".md");
          const m = src.media.cloneNode(true);
          m.classList.add("md");
          if (old) {
            m.classList.add("swap");
            old.replaceWith(m);
          } else n.appendChild(m);
          if (m.localName === "canvas" && src.media.width > 0 && src.media.height > 0) {
            try {
              m.getContext("2d").drawImage(src.media, 0, 0);
            } catch (_) {}
          }
          if (m.localName === "video") {
            m.muted = true;
            if (src.media._liveStream) m.srcObject = src.media._liveStream;
            const t = parseFloat(m.getAttribute("data-t"));
            if (t > 0) m.addEventListener("loadedmetadata", () => (m.currentTime = t), { once: true });
            if (m.hasAttribute("data-play")) m.play().catch(() => {});
          }
          if (m.classList && m.classList.contains("webgl-wrap")) {
            const origC = src.media.querySelector("canvas");
            const cloneC = m.querySelector("canvas");
            if (origC && cloneC && origC.width > 0 && origC.height > 0) {
              try { cloneC.getContext("2d").drawImage(origC, 0, 0); } catch (_) {}
            }
            const origV = src.media.querySelector("video");
            const cloneV = m.querySelector("video");
            if (origV && cloneV) {
              cloneV.muted = true;
              if (origV._liveStream) cloneV.srcObject = origV._liveStream;
              cloneV.play().catch(() => {});
            }
          }
          n._src = src;
          if (src.frame) {
            let fr = n.querySelector(".fr");
            if (!fr) {
              fr = document.createElement("div");
              fr.className = "fr";
              n.appendChild(fr);
            }
            fr.setAttribute("style", src.frame + `border-radius:${src.radius};`);
          }
        }
        const stBool = !!it.styled;
        if (n._stBool !== stBool) {
          n._stBool = stBool;
          n.classList.toggle("st", stBool);
        }
        const rad = stBool ? src.radius : `${Math.min(8, Math.min(w, h) * 0.2)}px`;
        if (n._rad !== rad) {
          n._rad = rad;
          n.style.borderRadius = rad;
        }
        const sh = stBool ? src.shadow : "";
        if (n._sh !== sh) {
          n._sh = sh;
          n.style.boxShadow = sh;
        }
        const bg = stBool && src.bg ? src.bg : "";
        if (n._bg !== bg) {
          n._bg = bg;
          n.style.backgroundColor = bg;
        }
      } else if (it.kind === "text") {
        let content;
        if (it.mode === "master") {
          if (!it._mv) it._mv = it.copyOf.full.cloneNode(true);
          content = it._mv;
        } else content = it.live;
        if (n.firstChild !== content) {
          n.textContent = "";
          n.appendChild(content);
        }
        if (it.mode !== "master" && it.rshown !== it.shown) {
          it._last = reveal(it, it.shown);
          it.rshown = it.shown;
        }
        const saBool = !!it.selAll;
        if (content._saBool !== saBool) {
          content._saBool = saBool;
          content.classList.toggle("sa", saBool);
        }
        const wantCaret = it.editing && !it.selAll && it.mode !== "master";
        if (wantCaret) {
          if (!it._caret) {
            it._caret = document.createElement("span");
            it._caret.className = "caret";
          }
          const last = it._last;
          if (last && last.parentNode) {
            if (it._caret.previousSibling !== last || it._caret.parentNode !== last.parentNode) {
              last.parentNode.insertBefore(it._caret, last.nextSibling);
            }
          } else if (content.firstChild !== it._caret) {
            content.insertBefore(it._caret, content.firstChild);
          }
        } else if (it._caret && it._caret.parentNode) it._caret.remove();
        if (it.scale !== 1) {
          const ox = it.tb.x - it.x + (it.align === "center" ? it.tb.w / 2 : it.align === "right" || it.align === "end" ? it.tb.w : 0);
          const to = `${ox}px ${it.tb.y - it.y}px`;
          if (n._to !== to) {
            n._to = to;
            n.style.transformOrigin = to;
          }
        }
      }
    }

    emitRipple(x, y) {
      if (this.glassConfig && this.glassConfig.ripples === false) return;
      if (x < -30 || y < -30 || x > this.W + 30 || y > this.H + 30) return;
      if (WASM && typeof WASM.pushRipple === "function") {
        WASM.pushRipple(x, y);
        return;
      }
      if (this._ripples.length >= 24) this._ripples.shift();
      this._ripples.push({ x, y, t: 0 });
    }

    pulse(x, y) {
      this.emitRipple(x, y);
    }

    _getSelBox(i) {
      let node = this._selPool[i];
      if (!node) {
        node = document.createElement("div");
        node.className = "sel-box";
        setMarkup(node, '<div class="sel-glass"></div><i class="sel-h tl"></i><i class="sel-h tr"></i><i class="sel-h bl"></i><i class="sel-h br"></i>');
        node._glass = node.firstChild;
        this.selections.appendChild(node);
        this._selPool.push(node);
      }
      return node;
    }

    _getBadge(i) {
      let node = this._badgePool[i];
      if (!node) {
        node = document.createElement("div");
        node.className = "badge";
        this.badges.appendChild(node);
        this._badgePool.push(node);
      }
      return node;
    }

    renderFxAndOverlays(E, dt) {
      const vp = E.vp;
      const W = this.W;
      const H = this.H;
      const dpr = this._dpr || 1;
      const ctx = this.fxCtx;
      const X = (x, st) => f1(st ? x : x - vp.sx + vp.ox);
      const Y = (y, st) => f1(st ? y : y - vp.sy + vp.oy);
      const dark = this.theme === "dark";
      const guideCol = dark ? "rgba(255,255,255,0.26)" : "rgba(15,23,42,0.24)";
      const accentLine = dark ? "rgba(116,185,255,0.78)" : "rgba(10,132,255,0.68)";
      const penLine = dark ? "rgba(226,232,240,0.65)" : "rgba(51,65,85,0.56)";
      const pearlFill = dark ? "rgba(255,255,255,0.35)" : "rgba(255,255,255,0.88)";
      const flashGlow = dark ? "rgba(255,255,255,0.9)" : "rgba(10,132,255,0.55)";
      const rippleCol = dark ? "rgba(255,255,255,0.72)" : "rgba(255,255,255,0.85)";
      const rt = this.glassConfig && this.glassConfig.showRulers ? E.rulers.t : 0;

      const boxes = [];
      const badgeItems = [];

      if (ctx) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, this.fxCanvas.width, this.fxCanvas.height);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        // 1. 对齐参考线
        for (const g of E.guides) {
          if (!g.vis || g.op <= 0) continue;
          ctx.save();
          ctx.globalAlpha = g.op;
          ctx.strokeStyle = g.flash > 0 ? accentLine : guideCol;
          ctx.lineWidth = 0.75 + g.flash * 0.6;
          if (g.flash > 0) {
            ctx.shadowColor = flashGlow;
            ctx.shadowBlur = 1.5 + g.flash * 2.5;
          }
          ctx.beginPath();
          if (g.axis === "x") {
            const x = X(g.cur);
            ctx.moveTo(x, 0);
            ctx.lineTo(x, H);
          } else {
            const y = Y(g.cur);
            ctx.moveTo(0, y);
            ctx.lineTo(W, y);
          }
          ctx.stroke();
          ctx.restore();
        }

        // 2. 钢笔折线与珍珠锚点
        for (const it of E.editLines) {
          const st = it.layer !== "world";
          const limit = Math.min(it.placed, it.pts.length);
          const o = it.owner;
          if (limit > 0 || o) {
            ctx.save();
            ctx.strokeStyle = penLine;
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            for (let i = 0; i < limit; i++) {
              const p = it.pts[i];
              const px = X(p.x + it.dx, st);
              const py = Y(p.y + it.dy, st);
              if (i === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            if (o) {
              const ox = X(o.x, o.sticky);
              const oy = Y(o.y, o.sticky);
              if (limit === 0) ctx.moveTo(ox, oy);
              else ctx.lineTo(ox, oy);
            }
            if (it.shut && limit > 0) ctx.closePath();
            ctx.stroke();
            ctx.fillStyle = pearlFill;
            ctx.lineWidth = 1.1;
            for (let i = 0; i < limit; i++) {
              const p = it.pts[i];
              const px = X(p.x + it.dx, st);
              const py = Y(p.y + it.dy, st);
              ctx.beginPath();
              ctx.arc(px, py, 3.4, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }
            ctx.restore();
          }
        }
      }

      // 3. 游标覆盖层（选区、下划线、标尺延伸线、尺寸标签）
      const pushBadge = (bx, by, acc, text) => {
        if (badgeItems.length >= 6) return;
        for (let i = 0; i < badgeItems.length; i++) {
          const b = badgeItems[i];
          if (Math.abs(bx - b.bx) < 92 && Math.abs(by - b.by) < 26) return;
        }
        badgeItems.push({ bx, by, acc, text });
      };

      if (E.userDragBox && E.userDragBox.w > 2 && E.userDragBox.h > 2) {
        const b = E.userDragBox;
        const bx0 = f1(b.x);
        const by0 = f1(b.y);
        const bw = f1(b.w);
        const bh = f1(b.h);
        boxes.push({ x: bx0, y: by0, w: bw, h: bh, handles: true, accent: !!b.accent, area: bw * bh });
        const bx = f1(clamp(bx0 + bw / 2, 42, Math.max(42, W - 42)));
        let by = f1(by0 + bh + 10);
        if (by > H - 84) by = f1(by0 - 26);
        if (by >= 10 && by <= H - 84) pushBadge(bx, by, !!b.accent, `${Math.round(bw)} × ${Math.round(bh)}`);
      }
      for (const c of E.cursors) {
        if (!c.ov) continue;
        const st = c.sticky;
        const cx = X(c.x, st);
        const cy = Y(c.y, st);
        const cursorVisible = cx >= -24 && cx <= W + 24 && cy >= -24 && cy <= H + 24;
        for (const v of c.ov()) {
          if (v.t === "box") {
            const x = X(v.b.x, st);
            const y = Y(v.b.y, st);
            const w = f1(v.b.w);
            const h = f1(v.b.h);
            const isAcc = v.color === "red";
            const boxVisible = w > 4 && h > 4 && x + w > 4 && x < W - 4 && y + h > 4 && y < H - 4;
            if (boxVisible) {
              boxes.push({ x, y, w, h, handles: !!v.handles, accent: isAcc, area: w * h });
            }
            if (ctx && v.underline && v.underline.w > 0 && boxVisible) {
              const u = v.underline;
              const ux = X(u.x, st);
              const uy = Y(u.y, st);
              ctx.save();
              ctx.strokeStyle = accentLine;
              ctx.lineWidth = 1.25;
              ctx.beginPath();
              ctx.moveTo(ux, uy);
              ctx.lineTo(ux + u.w, uy);
              ctx.stroke();
              ctx.restore();
            }
            if (ctx && v.rulerLines && rt > 0.05 && boxVisible && x > RULER + 4 && y > RULER + 4) {
              ctx.save();
              ctx.globalAlpha = rt * 0.72;
              ctx.strokeStyle = accentLine;
              ctx.lineWidth = 0.75;
              ctx.setLineDash([2, 2.5]);
              ctx.beginPath();
              ctx.moveTo(RULER, f1(y + h / 2));
              ctx.lineTo(x, f1(y + h / 2));
              ctx.moveTo(f1(x + w / 2), RULER);
              ctx.lineTo(f1(x + w / 2), y);
              ctx.stroke();
              ctx.restore();
            }
            // 仅当选框与对应游标均在可见视口内且未重叠时才显示尺寸徽章，彻底消除边缘粘连幽灵标签
            if (v.badge && boxVisible && cursorVisible) {
              const padX = (rt > 0.05 ? RULER : 0) + 38;
              const minY = (rt > 0.05 ? RULER : 0) + 6;
              const maxY = H - 84;
              const bx = f1(x + w / 2);
              let by = f1(y + h + 9);
              if (by > maxY) by = f1(y - 26);
              if (bx >= padX && bx <= W - 38 && by >= minY && by <= maxY) {
                pushBadge(bx, by, isAcc, v.badge);
              }
            }
          } else if (v.t === "measure") {
            const ax = X(v.a.x, st);
            const ay = Y(v.a.y, st);
            const zx = X(v.b.x, st);
            const zy = Y(v.b.y, st);
            if (ctx && cursorVisible) {
              ctx.save();
              ctx.strokeStyle = accentLine;
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(ax, ay);
              ctx.lineTo(zx, zy);
              ctx.stroke();
              ctx.restore();
            }
            const horiz = Math.abs(ay - zy) < 0.5;
            const padX = (rt > 0.05 ? RULER : 0) + 28;
            const minY = (rt > 0.05 ? RULER : 0) + 6;
            const maxY = H - 84;
            const bx = f1(horiz ? (ax + zx) / 2 : ax + 20);
            const by = f1(horiz ? ay + 8 : (ay + zy) / 2 - 10);
            if (cursorVisible && bx >= padX && bx <= W - 28 && by >= minY && by <= maxY) {
              pushBadge(bx, by, true, v.label);
            }
          }
        }
      }

      const cScale = clamp(this.glassConfig && typeof this.glassConfig.cursorScale === "number" ? this.glassConfig.cursorScale : 1.2, 0.7, 2.0);

      // 4. 全量 fxCanvas 批处理绘制多层苹果液态水晶玻璃选框与珍珠角点（0 DOM 选框节点操作，兼具高通透玻璃质感与极速帧率）
      if (ctx && boxes.length) {
        ctx.save();
        for (let i = 0; i < boxes.length; i++) {
          const bx = boxes[i];
          const rad = clamp(Math.min(bx.w, bx.h) * 0.16, 3.5, 13);
          const x = bx.x;
          const y = bx.y;
          const w = bx.w;
          const h = bx.h;

          // 对角半透液态玻璃主体填充
          const bodyGrad = ctx.createLinearGradient(x, y, x + w, y + h);
          if (bx.accent) {
            bodyGrad.addColorStop(0, "rgba(64,156,255,0.24)");
            bodyGrad.addColorStop(0.5, "rgba(10,132,255,0.07)");
            bodyGrad.addColorStop(1, "rgba(125,211,252,0.18)");
          } else if (dark) {
            bodyGrad.addColorStop(0, "rgba(255,255,255,0.22)");
            bodyGrad.addColorStop(0.48, "rgba(226,232,240,0.06)");
            bodyGrad.addColorStop(1, "rgba(255,255,255,0.14)");
          } else {
            bodyGrad.addColorStop(0, "rgba(255,255,255,0.58)");
            bodyGrad.addColorStop(0.48, "rgba(241,245,249,0.20)");
            bodyGrad.addColorStop(1, "rgba(255,255,255,0.44)");
          }

          ctx.beginPath();
          if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, rad);
          else ctx.rect(x, y, w, h);
          ctx.fillStyle = bodyGrad;
          ctx.fill();

          // 顶部曲面玻璃高光折射层 + 底部微弱反光沿
          if (w > 24 && h > 16) {
            ctx.save();
            ctx.clip();
            const sheenH = Math.min(h * 0.44, 42);
            const sheen = ctx.createLinearGradient(0, y, 0, y + sheenH);
            sheen.addColorStop(0, dark ? "rgba(255,255,255,0.18)" : "rgba(255,255,255,0.44)");
            sheen.addColorStop(1, "rgba(255,255,255,0)");
            ctx.fillStyle = sheen;
            ctx.fillRect(x, y, w, sheenH);

            ctx.beginPath();
            const insetBot = Math.min(rad * 0.7, 7);
            ctx.moveTo(x + insetBot, y + h - 1);
            ctx.lineTo(x + w - insetBot, y + h - 1);
            ctx.strokeStyle = dark ? "rgba(255,255,255,0.20)" : "rgba(255,255,255,0.62)";
            ctx.lineWidth = 0.9;
            ctx.stroke();
            ctx.restore();
          }

          // 外圈棱镜折射渐变倒角边
          if (bx.accent) {
            ctx.strokeStyle = accentLine;
          } else {
            const rimGrad = ctx.createLinearGradient(x, y, x + w, y + h);
            if (dark) {
              rimGrad.addColorStop(0, "rgba(255,255,255,0.94)");
              rimGrad.addColorStop(0.45, "rgba(255,255,255,0.26)");
              rimGrad.addColorStop(1, "rgba(255,255,255,0.78)");
            } else {
              rimGrad.addColorStop(0, "rgba(255,255,255,0.95)");
              rimGrad.addColorStop(0.48, "rgba(15,23,42,0.32)");
              rimGrad.addColorStop(1, "rgba(255,255,255,0.86)");
            }
            ctx.strokeStyle = rimGrad;
          }
          ctx.lineWidth = 1.35;
          ctx.beginPath();
          if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, rad);
          else ctx.rect(x, y, w, h);
          ctx.stroke();

          // 内嵌高光细边（双层倒角玻璃厚边质感）
          if (w > 14 && h > 14) {
            const ir = Math.max(2, rad - 1.25);
            ctx.beginPath();
            if (typeof ctx.roundRect === "function") ctx.roundRect(x + 1.25, y + 1.25, w - 2.5, h - 2.5, ir);
            else ctx.rect(x + 1.25, y + 1.25, w - 2.5, h - 2.5);
            ctx.strokeStyle = bx.accent
              ? (dark ? "rgba(125,211,252,0.42)" : "rgba(255,255,255,0.72)")
              : (dark ? "rgba(255,255,255,0.36)" : "rgba(255,255,255,0.88)");
            ctx.lineWidth = 0.9;
            ctx.stroke();
          }

          // 水晶珍珠角点（带偏心高光反射核）
          if (bx.handles) {
            const pts = [
              [x, y],
              [x + w, y],
              [x, y + h],
              [x + w, y + h],
            ];
            for (let j = 0; j < 4; j++) {
              const px = pts[j][0];
              const py = pts[j][1];
              ctx.beginPath();
              ctx.arc(px, py, 3.5, 0, Math.PI * 2);
              ctx.fillStyle = dark ? "rgba(241,245,250,0.94)" : "rgba(255,255,255,0.96)";
              ctx.fill();
              ctx.strokeStyle = dark ? "rgba(255,255,255,0.68)" : "rgba(15,23,42,0.30)";
              ctx.lineWidth = 0.9;
              ctx.stroke();

              ctx.beginPath();
              ctx.arc(px - 1, py - 1, 1.1, 0, Math.PI * 2);
              ctx.fillStyle = "rgba(255,255,255,0.98)";
              ctx.fill();
            }
          }
        }
        ctx.restore();
      }

      // 5. fxCanvas 批处理绘制尺寸胶囊徽章（0 DOM 标签节点操作）
      if (ctx && badgeItems.length) {
        ctx.save();
        ctx.font = '500 11px -apple-system,BlinkMacSystemFont,"SF Pro Text","Microsoft YaHei UI",system-ui,sans-serif';
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        for (let i = 0; i < badgeItems.length; i++) {
          const bi = badgeItems[i];
          const tw = ctx.measureText(bi.text).width;
          const pw = Math.round(tw + 18);
          const ph = 20;
          const px = Math.round(bi.bx - pw / 2);
          const py = Math.round(bi.by);
          ctx.beginPath();
          if (typeof ctx.roundRect === "function") ctx.roundRect(px, py, pw, ph, 10);
          else ctx.rect(px, py, pw, ph);
          ctx.fillStyle = dark ? "rgba(24,28,36,0.82)" : "rgba(255,255,255,0.88)";
          ctx.fill();
          ctx.strokeStyle = bi.acc
            ? (dark ? "rgba(64,156,255,0.58)" : "rgba(10,132,255,0.46)")
            : (dark ? "rgba(255,255,255,0.20)" : "rgba(15,23,42,0.14)");
          ctx.lineWidth = 0.85;
          ctx.stroke();
          ctx.fillStyle = bi.acc ? (dark ? "#60A5FA" : "#0A84FF") : (dark ? "#F5F5F7" : "#1D1D1F");
          ctx.fillText(bi.text, px + pw / 2, py + ph / 2 + 0.5);
        }
        ctx.restore();
      }

      // 6. Canvas2D 绘制双环晶莹点击波纹（浅色/深色背景均高对比清晰可见）
      if (ctx) {
        if (WASM && typeof WASM.stepRipples === "function") {
          const rip = WASM.stepRipples(dt);
          if (rip.count > 0) {
            ctx.save();
            const d = rip.data;
            for (let i = 0; i < rip.count; i++) {
              const o = i * 4;
              drawRipple(ctx, d[o], d[o + 1], d[o + 2] * 1.18, d[o + 3], dark);
            }
            ctx.restore();
          }
        } else if (this._ripples.length) {
          ctx.save();
          for (let i = this._ripples.length - 1; i >= 0; i--) {
            const r = this._ripples[i];
            r.t += dt;
            if (r.t >= 0.56) {
              this._ripples.splice(i, 1);
              continue;
            }
            const p = r.t / 0.56;
            const e = 1 - Math.pow(1 - p, 3);
            const rad = 32 * (0.16 + 1.06 * e);
            const alpha = p < 0.55 ? 0.94 - (0.5 * p) / 0.55 : 0.44 * (1 - (p - 0.55) / 0.45);
            drawRipple(ctx, r.x, r.y, rad, alpha, dark);
          }
          ctx.restore();
        }
      }

      // 7. Canvas2D + Rust WASM 视口裁切矩阵批量高速绘制全部纯无色水晶玻璃游标（500 游标 < 0.6ms）
      if (ctx && this.cursorAtlas) {
        const atlas = this.cursorAtlas;
        const pad = atlas.pad;
        const size = atlas.size;
        const theme = this.theme || "light";
        const shapes = (LG && LG.SHAPES) || ["arrow"];
        const isRainbow = atlas.cursorStyle === "rainbow";
        if (!isRainbow && WASM && typeof WASM.packRenderCursors === "function") {
          const packed = WASM.packRenderCursors(E.cursors, vp, W, H, dpr);
          const pd = packed.data;
          for (let i = 0; i < packed.count; i++) {
            const o = i * 6;
            const sid = pd[o + 4] | 0;
            const shape = shapes[sid] || "arrow";
            const [hx, hy] = HOT[shape] || HOT.arrow;
            const a = pd[o + 2] * cScale;
            const b = pd[o + 3] * cScale;
            const sprite = atlas.getById(sid, theme, pd[o + 5] > 0.5, i);
            ctx.setTransform(a, b, -b, a, pd[o], pd[o + 1]);
            ctx.drawImage(sprite, -(hx + pad), -(hy + pad), size, size);
          }
          ctx.setTransform(1, 0, 0, 1, 0, 0);
        } else {
          for (let i = 0; i < E.cursors.length; i++) {
            const c = E.cursors[i];
            const Xpos = c.sticky ? c.x : c.x - vp.sx + vp.ox;
            const Ypos = c.sticky ? c.y : c.y - vp.sy + vp.oy;
            if (Xpos < -64 || Ypos < -64 || Xpos > W + 64 || Ypos > H + 64) continue;
            const [hx, hy] = HOT[c.shape] || HOT.arrow;
            const s = (1 - c.press * 0.1) * cScale;
            const sprite = atlas.get(c.shape, theme, c.press > 0.35, c.id != null ? c.id : i);
            const rad = c.angle * DEG_TO_RAD;
            const cos = rad ? Math.cos(rad) * s : s;
            const sin = rad ? Math.sin(rad) * s : 0;
            ctx.setTransform(cos * dpr, sin * dpr, -sin * dpr, cos * dpr, Xpos * dpr, Ypos * dpr);
            ctx.drawImage(sprite, -(hx + pad), -(hy + pad), size, size);
          }
          ctx.setTransform(1, 0, 0, 1, 0, 0);
        }
      }
    }

    renderRulers(E) {
      const showRulers = !this.glassConfig || this.glassConfig.showRulers;
      const t = showRulers ? E.rulers.t : 0;
      if (t <= 0.001) {
        if (this._rulersVis) {
          this.rulers.style.display = "none";
          this._rulersVis = false;
        }
        return;
      }
      if (!this._rulersVis) {
        this.rulers.style.display = "";
        this._rulersVis = true;
      }
      const rt = f1(t);
      if (rt !== this._lastRt) {
        this._lastRt = rt;
        const shift = f1((t - 1) * 100);
        this._rulerTop.style.transform = `translateY(${shift}%)`;
        this._rulerLeft.style.transform = `translateX(${shift}%)`;
        this._rulerCorner.style.opacity = rt;
      }

      const vp = E.vp;
      const W = this.W;
      const H = this.H;
      const dpr = this._dpr || 1;
      const offX = Math.round(vp.sx - vp.ox);
      const offY = Math.round(vp.sy - vp.oy);

      // 收集选区投影与拖拽参考线用于脏键判断，未变化时直接跳过 Canvas 重绘
      const selBoxes = [];
      let keyAcc = `${W}x${H}:${dpr}:${this.theme}:${offX},${offY}`;
      for (const c of E.cursors) {
        if (!c.ov || c.sticky) continue;
        for (const v of c.ov()) {
          if (v.t !== "box" || !v.handles) continue;
          const l = f1(Math.max(0, v.b.x - vp.sx + vp.ox - RULER));
          const r = f1(Math.max(l, v.b.x + v.b.w - vp.sx + vp.ox - RULER));
          const tp = f1(Math.max(0, v.b.y - vp.sy + vp.oy - RULER));
          const bt = f1(Math.max(tp, v.b.y + v.b.h - vp.sy + vp.oy - RULER));
          const bxRound = Math.round(v.b.x);
          selBoxes.push({ l, r, tp, bt, bxRound });
          keyAcc += `|b:${l},${r},${tp},${bt},${bxRound}`;
        }
      }
      const dragGuides = [];
      for (const g of E.guides) {
        if (!g.dragging) continue;
        const cur = f1(g.cur);
        dragGuides.push({ axis: g.axis, cur });
        keyAcc += `|g:${g.axis}:${cur}`;
      }

      if (keyAcc === this._rulerDirtyKey) return;
      this._rulerDirtyKey = keyAcc;

      const dark = this.theme === "dark";
      const tickCol = dark ? "rgba(255,255,255,0.28)" : "rgba(15,23,42,0.32)";
      const textCol = dark ? "rgba(255,255,255,0.50)" : "rgba(29,29,31,0.52)";
      const selFill = dark ? "rgba(64,156,255,0.18)" : "rgba(10,132,255,0.11)";
      const accCol = dark ? "#409CFF" : "#0A84FF";
      const font = `500 9px -apple-system, BlinkMacSystemFont, "PingFang SC", "SF Pro Text", "Microsoft YaHei UI", system-ui, sans-serif`;

      const topW = Math.max(1, W - RULER);
      const leftH = Math.max(1, H - RULER);
      const tc = this._rulerTopCanvas;
      const tctx = this._rulerTopCtx;
      if (tc.width !== Math.round(topW * dpr) || tc.height !== Math.round(RULER * dpr)) {
        tc.width = Math.round(topW * dpr);
        tc.height = Math.round(RULER * dpr);
      }
      tctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      tctx.clearRect(0, 0, topW, RULER);

      for (const sb of selBoxes) {
        if (sb.r > sb.l) {
          tctx.fillStyle = selFill;
          tctx.fillRect(sb.l, 0, sb.r - sb.l, RULER);
        }
      }
      const step = 100;
      const x0 = Math.floor((vp.sx - vp.ox) / step) * step;
      tctx.strokeStyle = tickCol;
      tctx.fillStyle = textCol;
      tctx.font = font;
      tctx.lineWidth = 1;
      tctx.beginPath();
      for (let c = x0; c - vp.sx + vp.ox < W; c += step / 2) {
        const vx = c - vp.sx + vp.ox;
        if (vx < RULER) continue;
        const x = f1(vx - RULER);
        const major = c % step === 0;
        tctx.moveTo(x, major ? 14 : 18);
        tctx.lineTo(x, RULER);
        if (major) tctx.fillText(String(c), f1(x + 3.5), 11);
      }
      tctx.stroke();

      for (const sb of selBoxes) {
        if (sb.r > sb.l) {
          tctx.fillStyle = accCol;
          tctx.fillText(String(sb.bxRound), f1(sb.l + 3.5), 11);
        }
      }

      const lc = this._rulerLeftCanvas;
      const lctx = this._rulerLeftCtx;
      if (lc.width !== Math.round(RULER * dpr) || lc.height !== Math.round(leftH * dpr)) {
        lc.width = Math.round(RULER * dpr);
        lc.height = Math.round(leftH * dpr);
      }
      lctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      lctx.clearRect(0, 0, RULER, leftH);
      for (const sb of selBoxes) {
        if (sb.bt > sb.tp) {
          lctx.fillStyle = selFill;
          lctx.fillRect(0, sb.tp, RULER, sb.bt - sb.tp);
        }
      }
      const y0 = Math.floor((vp.sy - vp.oy) / step) * step;
      lctx.strokeStyle = tickCol;
      lctx.fillStyle = textCol;
      lctx.font = font;
      lctx.lineWidth = 1;
      lctx.beginPath();
      for (let c = y0; c - vp.sy + vp.oy < H; c += step / 2) {
        const vy = c - vp.sy + vp.oy;
        if (vy < RULER) continue;
        const y = f1(vy - RULER);
        const major = c % step === 0;
        lctx.moveTo(major ? 14 : 18, y);
        lctx.lineTo(RULER, y);
        if (major) {
          lctx.save();
          lctx.translate(11, f1(y - 3.5));
          lctx.rotate(-Math.PI / 2);
          lctx.fillText(String(c), 0, 0);
          lctx.restore();
        }
      }
      lctx.stroke();

      for (const g of dragGuides) {
        if (g.axis === "x") {
          const vx = g.cur - vp.sx + vp.ox;
          if (vx >= RULER) {
            const x = f1(vx - RULER);
            tctx.strokeStyle = accCol;
            tctx.beginPath();
            tctx.moveTo(x, 0);
            tctx.lineTo(x, RULER);
            tctx.stroke();
            tctx.fillStyle = accCol;
            tctx.fillText(String(Math.round(g.cur)), f1(x + 4), 11);
          }
        } else {
          const vy = g.cur - vp.sy + vp.oy;
          if (vy >= RULER) {
            const y = f1(vy - RULER);
            lctx.strokeStyle = accCol;
            lctx.beginPath();
            lctx.moveTo(0, y);
            lctx.lineTo(RULER, y);
            lctx.stroke();
          }
        }
      }
    }

    render(E, dt = 0.016) {
      this.syncWorld();
      if (this.backdrops && this.backdrops.length) {
        const o = f1(clamp((Math.abs(E.vp.sy - this.bdStart) - 8) / 80, 0, 1));
        if (o !== this._bdO) {
          this._bdO = o;
          for (const d of this.backdrops) d.style.opacity = o;
        }
      }
      if (E.dirtyItems && E.dirtyItems.size) {
        for (const it of E.dirtyItems) this.renderItem(it);
        E.dirtyItems.clear();
      } else if (!E.dirtyItems && E.items) {
        for (const it of E.items) this.renderItem(it);
      }
      this.renderFxAndOverlays(E, dt);
      this.renderRulers(E);
    }
  }

  // ----------------------------------------------------------------- engine

  class Engine {
    constructor(view) {
      this.view = view;
      this.vp = view.vp;
      this.items = null;
      this.dirtyItems = new Set();
      activeDirty = this.dirtyItems;
      this.tasks = [];
      this.groups = [];
      this.guides = [];
      this.editLines = new Set();
      this.cursors = [];
      this.started = false;
      this.ready = false;
      this.frontier = 0;
      this.vel = 0;
      this.tempo = 1;
      this.speed = 1;
      this.time = 0;
      this.rulers = { want: 0, t: 0, lastNeed: -10 };
      this.lastScroll = null;
      this.nextId = 0;
      this.spawnCooldown = 0;
      this.flocking = false;
      this.lastT = null;
      this.tv = { x: 0, y: 0 };
      this.mouse = null;
      this.retired = 0;
      this.peakActive = 0;
      this.doneCount = 0;
      this.waitCount = 0;
      this.vortexMode = false;
      this.userDragBox = null;
      this.burstTimer = 0;
      this._burstPt = null;
      this.density = getDensity(view.glassConfig);
      const vp = this.vp;
      const introCount = view.glassConfig && view.glassConfig.skipIntro ? 0 : this.density.intro;
      for (let n = 0; n < introCount; n++) {
        const side = n % 2 === 0;
        const p = this.fromViewport(side ? vp.ox - 40 - rand(0, 200) : vp.ox + vp.vw + 40 + rand(0, 200), vp.oy + rand(0.05, 0.95) * vp.vh);
        const c = this.makeCursor(p.x, p.y, n < this.density.min);
        c.follow = true;
        this.cursors.push(c);
      }
    }

    setModel(m) {
      this.items = m.items;
      this.tasks = m.tasks;
      this.groups = m.groups;
      this.guides = m.guides;
      this.guideDeps = new Map(m.guides.map((g) => [g, g.deps || []]));
      this.waitCount = m.tasks.length;
      this.ready = true;
    }

    makeCursor(x, y, home = false) {
      const id = this.nextId++;
      const fast = Math.random() < 0.25;
      return {
        id, x, y, home,
        name: NAMES[id % NAMES.length],
        shape: "arrow", press: 0, task: null, gen: null, ov: null,
        idleFor: 0, leaving: false, worked: false, sticky: false,
        vx: 0, vy: 0, angle: 0,
        speed: fast ? rand(1000, 1500) : rand(300, 750),
        force: fast ? rand(3500, 6000) : rand(700, 1800),
        spin: fast ? rand(2.2, 3.4) : rand(0.8, 1.8),
        curl: rand(-1, 1), orbit: rand(70, 170), follow: false,
      };
    }

    get viewTop() {
      return this.vp.sy;
    }
    get viewBot() {
      return this.vp.sy + this.vp.vh;
    }
    fromViewport(x, y) {
      const vp = this.vp;
      return { x: x - vp.ox + vp.sx, y: y - vp.oy + vp.sy };
    }
    taskY(t) {
      return t.layer === "world" ? t.y : this.viewTop + t.y;
    }

    // screen position of a cursor / an item (for panning and loudness)
    scr(c) {
      const vp = this.vp;
      return c.sticky ? { x: c.x, y: c.y } : { x: c.x - vp.sx + vp.ox, y: c.y - vp.sy + vp.oy };
    }

    sfxPlace(kind, it, b) {
      const vp = this.vp;
      b = b || this.bounds(it);
      let x = b.x + b.w / 2;
      let y = b.y + b.h / 2;
      if (!it || it.layer === "world") {
        x += vp.ox - vp.sx;
        y += vp.oy - vp.sy;
      }
      if (this.view && (kind === "rect" || kind === "image" || kind === "dup" || kind === "text" || kind === "edit")) {
        this.view.emitRipple(x, y);
      }
      if (!this.sfx) return;
      this.sfx.place(kind, x, y, b.w, b.h, vp.vw, vp.vh, (it && it.fs) || 0);
    }

    start() {
      if (this.started || !this.ready) return;
      this.started = true;
      this.startTime = this.time;
      for (const c of this.cursors) {
        c.follow = false;
        c.gen = null;
        c.angle = ((((c.angle + 180) % 360) + 360) % 360) - 180;
      }
      if (this.sfx) this.sfx.start();
      if (this.onStart) this.onStart();
    }

    bounds(it) {
      if (it.kind === "text") {
        let h = it.tb.h;
        if (it.editing && !it.selAll && it.total) {
          const lines = Math.max(1, Math.round(it.tb.h / it.lh));
          h = Math.min(it.tb.h, Math.max(it.lh, Math.ceil((it.shown / it.total) * lines) * it.lh));
        }
        const s = it.scale;
        const ax = it.align === "center" ? it.tb.w * (1 - s) / 2 : it.align === "right" || it.align === "end" ? it.tb.w * (1 - s) : 0;
        return { x: it.tb.x + it.dx + ax, y: it.tb.y + it.dy, w: it.tb.w * s, h: h * s };
      }
      if (it.kind === "line") {
        return { x: it.x + it.dx, y: it.y + it.dy, w: it.w, h: it.h };
      }
      return {
        x: it.x + it.dx,
        y: it.y + it.dy,
        w: it.draw ? it.draw.w : it.w,
        h: it.draw ? it.draw.h : it.h,
      };
    }

    unionBounds(list) {
      const bs = list.map((it) => this.bounds(it));
      const x = Math.min(...bs.map((b) => b.x));
      const y = Math.min(...bs.map((b) => b.y));
      return { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y };
    }

    underline(it, b) {
      return { x: b.x, y: b.y + (it.lh * 0.5 + it.fs * 0.42) * it.scale, w: Math.min(b.w, it.tb.w * it.scale), h: 0 };
    }

    selection(it, extra) {
      const b = this.bounds(it);
      return Object.assign(
        {
          t: "box",
          b,
          handles: true,
          badge: `${Math.round(b.w)} × ${Math.round(b.h)}`,
          rulerLines: true,
          underline: it.kind === "text" ? this.underline(it, b) : undefined,
        },
        extra,
      );
    }

    available() {
      const out = [];
      for (const t of this.tasks) {
        if (t.state !== "wait") continue;
        if (t.layer === "world" && t.gate > this.frontier) continue;
        let ok = true;
        for (const d of t.deps)
          if (d.state !== "done") {
            ok = false;
            break;
          }
        if (ok) out.push(t);
      }
      return out;
    }

    pick(c, list) {
      let best = null;
      let bestS = Infinity;
      const top = this.viewTop - 40;
      const bot = this.viewBot;
      const cy = c.sticky ? c.y + this.viewTop : c.y;
      for (const t of list) {
        const y = this.taskY(t);
        // 进度统一：不再让当前视口优先——全页可做任务按稳定哈希混排，跨分带同时推进、同一时间收尾
        const h = (t.id * 2654435761) >>> 0;
        const s = (h % 4096) + Math.abs(y - cy) * 0.02 - (t.spec.type === "guide" ? 5e5 : 0);
        if (s < bestS) {
          bestS = s;
          best = t;
        }
      }
      return best;
    }

    // work that's unlocked but unfinished (things past the frontier need scrolling, not waiting)
    backlog() {
      let n = 0;
      for (const t of this.tasks) if (t.state !== "done" && (t.layer !== "world" || t.gate <= this.frontier)) n++;
      return n;
    }

    step(dt) {
      dt = Math.min(dt, 0.05);
      this.time += dt;
      const vp = (this.vp = this.view.vp);
      const sv = Math.abs(vp.sy - (this.lastScroll == null ? vp.sy : this.lastScroll)) / Math.max(dt, 0.001);
      this.lastScroll = vp.sy;
      this.vel = Math.max(this.vel * Math.exp(-dt * 1.2), this.vel * 0.7 + sv * 0.3);
      if (this.started) this.frontier = Math.max(this.frontier, this.viewBot);
      const avail = this.started ? this.available() : [];
      this.tempo = clamp(2.1 + this.vel / 900 + (avail.length / Math.max(1, this.cursors.length)) * 0.5, 2.1, 4.5) * this.speed;

      if (this.rulers.want > 0) this.rulers.lastNeed = this.time;
      const rt = this.time - this.rulers.lastNeed < 0.7 ? 1 : 0;
      this.rulers.t += (rt - this.rulers.t) * Math.min(1, dt * 10);
      if (Math.abs(rt - this.rulers.t) < 0.002) this.rulers.t = rt;

      for (const g of this.guides) {
        if (!g.vis) continue;
        if (g.flash > 0) g.flash = Math.max(0, g.flash - dt * 1.5);
        const deps = this.guideDeps.get(g) || [];
        if (g.shownAt == null) g.shownAt = this.time;
        if (!g.dragging && g.op > 0 && this.time - g.shownAt > 7 && !deps.some((t) => t.state === "active")) g.op = Math.max(0, g.op - dt * 1.2);
        else if (!g.dragging && deps.every((t) => t.state === "done")) {
          const last = Math.max(0, ...deps.map((t) => t.doneAt));
          if (this.time - last > 1.2 && g.op > 0) g.op = Math.max(0, g.op - dt * 1.2);
        }
      }

      if (window.__swarmBootMode && !this.flocking && this.started && this.waitCount > 0 && this.backlog() === 0 && this.cursors.every((c) => !c.task)) {
        for (const t of this.tasks) {
          if (t.state === "wait") {
            t.state = "done";
            t.doneAt = this.time;
            this.waitCount--;
            this.doneCount++;
            if (t.item) {
              t.item.done = true;
              t.item.mode = "own";
              if (t.item.total) t.item.shown = t.item.total;
              bump(t.item);
            }
          }
        }
      }

      if (!this.flocking && this.started && this.waitCount === 0) {
        for (const c of this.cursors)
          if (!c.task && !c.follow) {
            c.follow = true;
            c.gen = null;
            c.leaving = false;
            c.ov = null;
            c.shape = "arrow";
          }
        if (this.cursors.every((c) => c.follow)) {
          this.flocking = true;
          this.endTime = this.time;
          if (this.onComplete) this.onComplete();
        }
      }
      if (this.flocking) {
        this.flock(dt);
        return;
      }
      if (!this.started) {
        const center = this.fromViewport(vp.ox + vp.vw / 2, vp.oy + vp.vh / 2);
        if (this.follow(dt, this.cursors, center, 0.7) && this.ready) this.start();
        return;
      }

      if (!this.tour && this.backlog() === 0 && this.cursors.every((c) => !c.task)) {
        if (!this.mouse) {
          // 建站已完成（包括当前视口所有元素重塑完毕）且页面上没有用户鼠标：全部游标飞向右下角彻底消失
          for (const c of [...this.cursors]) {
            c.follow = false;
            c.ov = null;
            c.shape = "arrow";
            if (!c.leaving || !c.gen) {
              c.leaving = true;
              c.gen = this.leave(c, true);
            }
            const stepDt = c.task ? Math.min(0.14, dt * tailBoost) : dt;
        if (c.gen.next(stepDt).done) {
              if (c.worked) this.retired++;
              const ix = this.cursors.indexOf(c);
              if (ix !== -1) this.cursors.splice(ix, 1);
            }
          }
          return;
        }
        // 页面上有用户鼠标：围绕鼠标所在位置呈圆形不断旋转
        const den = this.density || DEFAULT_DENSITY;
        for (let i = 0; i < this.cursors.length; i++) {
          const c = this.cursors[i];
          c.ov = null;
          c.shape = "arrow";
          if (i < den.flock) {
            if (c.leaving || !c.follow) {
              c.leaving = false;
              c.follow = true;
              c.gen = null;
            }
          } else {
            c.follow = false;
            if (!c.leaving || !c.gen) {
              c.leaving = true;
              c.gen = this.leave(c, true);
            }
          }
        }
        for (const c of [...this.cursors]) {
          if (c.leaving && c.gen && c.gen.next(dt).done) {
            if (c.worked) this.retired++;
            const ix = this.cursors.indexOf(c);
            if (ix !== -1) this.cursors.splice(ix, 1);
          }
        }
        this.spawnCooldown -= dt;
        if (this.cursors.length < den.flock && this.spawnCooldown <= 0) {
          const p = this.fromViewport(vp.ox + vp.vw + 36 + rand(0, 48), vp.oy + vp.vh + 36 + rand(0, 48));
          const c = this.makeCursor(p.x, p.y);
          c.follow = true;
          this.cursors.push(c);
          this.spawnCooldown = 0.025;
        }
        const activeOrbit = this.cursors.filter((c) => !c.leaving);
        if (activeOrbit.length) this.ringFollow(dt, activeOrbit);
        return;
      }

      if (avail.length > 0) {
        for (const c of this.cursors) {
          if (!c.task && (c.follow || c.leaving)) {
            c.follow = false;
            c.leaving = false;
            c.gen = null;
          }
        }
      }

      if (this.cursors.some((c) => c.follow))
        this.follow(
          dt,
          this.cursors.filter((c) => c.follow),
        );

      const den = this.density || DEFAULT_DENSITY;
      this.spawnCooldown -= dt;
      const busy = this.cursors.filter((c) => c.task).length;
      const workDemand = busy + avail.length;
      const want = workDemand === 0 ? 0 : clamp(Math.min(workDemand, den.max), Math.min(den.min, workDemand), den.max);
      const active = this.cursors.filter((c) => !c.leaving).length;
      if (active > this.peakActive) this.peakActive = active;
      if (active < want && this.spawnCooldown <= 0) {
        const need = want - active;
        for (let k = 0; k < need; k++) {
          const left = Math.random() < 0.5;
          const p = this.fromViewport(left ? vp.ox - 40 : vp.ox + vp.vw + 40, vp.oy + rand(0.2, 0.8) * vp.vh);
          this.cursors.push(this.makeCursor(p.x, p.y));
        }
        this.spawnCooldown = 0.025;
      }

      // 收尾同步加速：当前视口队列即将清空时，平滑提速仍在收尾的慢游标，使最后一批游标几乎同时齐刷刷完成
      let tailBoost = 1;
      if (avail.length === 0 && busy > 0) {
        const ratio = clamp(1 - busy / Math.max(2, Math.min(den.max, 18)), 0, 1);
        tailBoost = 1.75 + ratio * 2.4;
      } else if (avail.length <= 4 && busy > 0) {
        tailBoost = 1.35;
      }

      for (const c of this.cursors) {
        if (c.task || c.leaving || c.follow) continue;
        const t = this.pick(c, avail);
        if (!t) continue;
        avail.splice(avail.indexOf(t), 1);
        t.state = "active";
        this.waitCount--;
        c.task = t;
        c.worked = true;
        c.idleFor = 0;
        if (t.layer !== "world") {
          c.sticky = true;
          c.x += vp.ox - vp.sx;
          c.y += vp.oy - vp.sy;
        }
        c.gen = this.run(c, t);
      }

      for (const c of [...this.cursors]) {
        if (c.follow) continue;
        c.press = Math.max(0, c.press - dt * 6);
        if (c.angle !== 0) c.angle = Math.abs(c.angle) < 0.5 ? 0 : c.angle * (1 - Math.min(1, dt * 10));
        if (!c.task) {
          c.idleFor += dt;
          // 杜绝闲置游标在页面上乱逛：没有可分配元素超过 0.25s 直接飞往右下角退出
          if (!c.leaving && c.idleFor > 0.06) {
            c.leaving = true;
            c.gen = this.leave(c, true);
          }
          if (!c.gen) c.gen = this.idle(c);
        }
        const stepDt = c.task ? Math.min(0.14, dt * tailBoost) : dt;
        if (c.gen.next(stepDt).done) {
          if (c.task) {
            c.task.state = "done";
            c.task.doneAt = this.time;
            this.doneCount++;
            c.task = null;
            c.ov = null;
            if (c.sticky) {
              c.sticky = false;
              c.x -= vp.ox - vp.sx;
              c.y -= vp.oy - vp.sy;
            }
            c.shape = "arrow";
          }
          c.gen = null;
          if (c.leaving) {
            if (c.worked) this.retired++;
            this.cursors.splice(this.cursors.indexOf(c), 1);
          }
        }
      }
    }

    flockTarget() {
      if (this.mouse) return this.fromViewport(this.mouse.x, this.mouse.y);
      const vp = this.vp;
      return this.fromViewport(vp.ox + vp.vw * 0.5, vp.oy + vp.vh * 0.5);
    }

    flock(dt) {
      if (this.releasing) {
        for (const c of [...this.cursors]) {
          c.leaving = true;
          c.follow = false;
          c.ov = null;
          c.shape = "arrow";
          if (!c.gen) c.gen = this.leave(c, true);
          const stepDt = c.task ? Math.min(0.14, dt * tailBoost) : dt;
        if (c.gen.next(stepDt).done) {
            const ix = this.cursors.indexOf(c);
            if (ix !== -1) this.cursors.splice(ix, 1);
          }
        }
        return;
      }
      if (!this.mouse) {
        // 建站已完成且页面上没有用户鼠标：所有游标自动飞向右下角并消失
        for (const c of [...this.cursors]) {
          c.follow = false;
          c.ov = null;
          c.shape = "arrow";
          if (!c.leaving || !c.gen) {
            c.leaving = true;
            c.gen = this.leave(c, true);
          }
          const stepDt = c.task ? Math.min(0.14, dt * tailBoost) : dt;
        if (c.gen.next(stepDt).done) {
            const ix = this.cursors.indexOf(c);
            if (ix !== -1) this.cursors.splice(ix, 1);
          }
        }
        return;
      }
      // 页面上有用户鼠标：取消离场，游标从右下角飞入并围绕当前鼠标位置呈圆形旋转
      const den = this.density || DEFAULT_DENSITY;
      for (let i = 0; i < this.cursors.length; i++) {
        const c = this.cursors[i];
        if (i < den.flock) {
          if (c.leaving) {
            c.leaving = false;
            c.gen = null;
            c.follow = true;
          }
        } else {
          c.follow = false;
          if (!c.leaving || !c.gen) {
            c.leaving = true;
            c.gen = this.leave(c, true);
          }
        }
      }
      for (const c of [...this.cursors]) {
        if (c.leaving && c.gen && c.gen.next(dt).done) {
          const ix = this.cursors.indexOf(c);
          if (ix !== -1) this.cursors.splice(ix, 1);
        }
      }
      this.spawnCooldown -= dt;
      if (this.cursors.length < den.flock && this.spawnCooldown <= 0) {
        const vp = this.vp;
        const p = this.fromViewport(vp.ox + vp.vw + 36 + rand(0, 48), vp.oy + vp.vh + 36 + rand(0, 48));
        const c = this.makeCursor(p.x, p.y);
        c.follow = true;
        this.cursors.push(c);
        this.spawnCooldown = 0.025;
      }
      const activeOrbit = this.cursors.filter((c) => !c.leaving);
      if (activeOrbit.length) this.ringFollow(dt, activeOrbit);
    }

    // 重构完成后围鼠标的圆环：不再瞬间精确等分——从各自入场角度 ease 到 2π/n 槽位（5s 渐变），
    // 叠加呼吸/摆动/调速 → 有律动、慢慢变均匀，不是死板几何圆。
    ringFollow(dt, list) {
      const n = list.length;
      if (!n) return;
      const o = this.flockTarget();
      const t = this.time;
      if (this._ringStart == null) {
        this._ringStart = t;
        for (const c of list) if (c._ringA0 == null) c._ringA0 = Math.atan2(c.y - o.y, c.x - o.x);
      }
      const age = t - this._ringStart;
      const p = Math.min(1, Math.max(0, age / 5.0));
      const ease = p * p * (3 - 2 * p);
      const order = list.slice().sort((u, v) => (u.id || 0) - (v.id || 0));
      const slot = new Map();
      for (let i = 0; i < n; i++) slot.set(order[i], i);
      const rot = t * 0.55 + 0.45 * Math.sin(t * 0.27); // 转速有起伏（律动）
      const R = 165 * (1 + 0.09 * Math.sin(t * 0.8) + 0.035 * Math.sin(t * 1.9 + 0.7));
      for (const c of list) {
        const i = slot.get(c);
        const slotTh = rot + (i / n) * Math.PI * 2;
        let d = slotTh - (c._ringA0 ?? 0);
        d = Math.atan2(Math.sin(d), Math.cos(d));
        const wob = (0.10 * Math.sin(t * 0.9 + (c.id || 0) * 1.7) + 0.05 * Math.sin(t * 1.7 + (c.id || 0) * 0.6)) * (0.4 + 0.6 * ease);
        const th = (c._ringA0 ?? 0) + d * ease + wob;
        const rr = R + 20 * Math.sin(t * 1.25 + (c.id || 0) * 0.9) + (c.orbit - 120) * 0.22;
        const tx = o.x + Math.cos(th) * rr;
        const ty = o.y + Math.sin(th) * rr;
        const tvx = -Math.sin(th) * rr * 0.55;
        const tvy = Math.cos(th) * rr * 0.55;
        c.vx += ((tx - c.x) * 16 + (tvx - c.vx) * 5) * dt;
        c.vy += ((ty - c.y) * 16 + (tvy - c.vy) * 5) * dt;
        const sp = Math.hypot(c.vx, c.vy), mx = Math.max(c.speed * 2.5, 1600);
        if (sp > mx) { c.vx *= mx / sp; c.vy *= mx / sp; }
        c.x += c.vx * dt;
        c.y += c.vy * dt;
        if (sp > 30) {
          const da = ((((Math.atan2(c.vy, c.vx) * 180) / Math.PI + 128 - c.angle + 540) % 360) + 360) % 360 - 180;
          c.angle += da * Math.min(1, dt * 8);
          c.press = Math.max(0, c.press - dt * 6);
        }
      }
    }

    // Boids 群体动力学：优先调用 Rust/WASM 线性内存步进（120+ 游标零 GC 分配）
    follow(dt, list, target, scale = 1) {
      if (this.burstTimer > 0) this.burstTimer = Math.max(0, this.burstTimer - dt);
      const m = this.mouse ? this.fromViewport(this.mouse.x, this.mouse.y) : null;
      const o = target || this.flockTarget();
      const time = this.time;
      if (m && this.lastT && dt > 0) {
        const k = Math.min(1, dt * 18);
        this.tv.x += ((m.x - this.lastT.x) / dt - this.tv.x) * k;
        this.tv.y += ((m.y - this.lastT.y) / dt - this.tv.y) * k;
      }
      this.lastT = m;
      const applyInteractiveFx = () => {
        if (this.burstTimer > 0) {
          const bp = this._burstPt || m || o;
          const k = dt * (this.burstTimer / 0.25);
          for (const c of list) {
            const dx = c.x - bp.x;
            const dy = c.y - bp.y;
            const d = Math.hypot(dx, dy) || 1;
            if (d < 460) {
              const str = (1 - d / 460) * 2600 * k;
              c.vx += (dx / d) * str;
              c.vy += (dy / d) * str;
            }
          }
        }
        if (this.vortexMode) {
          const vp = m || o;
          for (const c of list) {
            const dx = c.x - vp.x;
            const dy = c.y - vp.y;
            const d = Math.hypot(dx, dy) || 1;
            const nx = dx / d;
            const ny = dy / d;
            c.vx += (-ny * 760 - nx * clamp(d - 68, -220, 420) * 1.8) * dt;
            c.vy += (nx * 760 - ny * clamp(d - 68, -220, 420) * 1.8) * dt;
          }
        }
      };
      if (WASM && typeof WASM.stepBoids === "function") {
        WASM.stepBoids(list, dt, o.x, o.y, time, scale, m, this.tv);
        applyInteractiveFx();
        return;
      }
      const R = 135 * scale * (1 + 0.18 * Math.sin(time * 0.55));
      const swirl = Math.tanh(Math.cos(time * 0.11) * 3);
      const want = [];
      for (const c of list) {
        const vx = c.x - o.x;
        const vy = c.y - o.y;
        const d = Math.hypot(vx, vy) || 0.01;
        const nx = vx / d;
        const ny = vy / d;
        const ang = Math.atan2(vy, vx);
        const off = (c.orbit - 120) * 0.55 * scale;
        const rr = R * (1 + 0.3 * Math.sin(3 * ang + time * 0.7)) + off;
        const tang = 300 * (0.7 + c.spin * 0.2) * swirl;
        const rad = clamp((rr - d) * 4, -2600, 1400);
        const far = Math.min(1, Math.max(0, (d - rr) / 600));
        want.push([-ny * tang + nx * rad - ny * c.curl * 400 * far, nx * tang + ny * rad + nx * c.curl * 400 * far]);
      }
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        let ax = 0;
        let ay = 0;
        let wsum = 0;
        for (let j = 0; j < list.length; j++) {
          if (j === i) continue;
          const q = list[j];
          const d = Math.hypot(q.x - c.x, q.y - c.y);
          if (d > 90) continue;
          const w = 1 - d / 90;
          ax += q.vx * w;
          ay += q.vy * w;
          wsum += w;
        }
        let [fx, fy] = want[i];
        if (wsum > 0) {
          fx = fx * 0.7 + (ax / wsum) * 0.3;
          fy = fy * 0.7 + (ay / wsum) * 0.3;
        }
        const dist = Math.max(0, Math.hypot(c.x - o.x, c.y - o.y) - 180 * scale);
        const maxV = c.speed * (1.3 + Math.min(3.2, dist / 90));
        const L = Math.hypot(fx, fy);
        if (L > maxV) {
          fx *= maxV / L;
          fy *= maxV / L;
        }
        let gx = (fx - c.vx) * 6;
        let gy = (fy - c.vy) * 6;
        const maxF = c.force * (1.4 + Math.min(5, dist / 50));
        const G = Math.hypot(gx, gy);
        if (G > maxF) {
          gx *= maxF / G;
          gy *= maxF / G;
        }
        c.vx += gx * dt;
        c.vy += gy * dt;
        c.x += c.vx * dt;
        c.y += c.vy * dt;
      }
      const R0 = 48;
      let touched = false;
      if (m)
        for (const c of list) {
          const vx = c.x - m.x;
          const vy = c.y - m.y;
          const d = Math.hypot(vx, vy) || 0.01;
          if (d >= R0) continue;
          touched = true;
          const nx = vx / d;
          const ny = vy / d;
          c.x = m.x + nx * R0;
          c.y = m.y + ny * R0;
          const rel = (c.vx - this.tv.x) * nx + (c.vy - this.tv.y) * ny;
          if (rel < 0) {
            c.vx -= nx * rel * 1.6;
            c.vy -= ny * rel * 1.6;
          }
          c.vx += nx * 260;
          c.vy += ny * 260;
        }
      for (const c of list) {
        if (Math.hypot(c.vx, c.vy) < 30) continue;
        const d = ((((Math.atan2(c.vy, c.vx) * 180) / Math.PI + 128 - c.angle + 540) % 360) + 360) % 360 - 180;
        c.angle += d * Math.min(1, dt * 8);
        c.press = Math.max(0, c.press - dt * 6);
      }
      return touched;
    }

    // ------------------------------------------------------- primitives

    *wait(t) {
      let n = 0;
      while (n < t) n += (yield) * this.tempo;
    }

    *moveTo(c, target, o = {}) {
      const get = typeof target === "function" ? target : () => target;
      const x0 = c.x;
      const y0 = c.y;
      const p0 = get();
      const dist = Math.hypot(p0.x - x0, p0.y - y0);
      if (dist < 0.5) {
        c.x = p0.x;
        c.y = p0.y;
        if (o.onStep) o.onStep();
        return;
      }
      const dur = clamp(0.12 + Math.sqrt(dist) * 0.021, 0.14, 0.9) / (o.speed || 1);
      const bend = (o.bend != null ? o.bend : (Math.random() < 0.5 ? -1 : 1) * rand(0.04, 0.14)) * Math.min(dist, 600);
      let t = 0;
      while (t < dur) {
        t += (yield) * this.tempo;
        const k = Math.min(1, t / dur);
        const e = o.drag || k < 0.15 ? easeInOut(k) : easeOut(k);
        const p = get();
        const dx = p.x - x0;
        const dy = p.y - y0;
        const L = Math.hypot(dx, dy) || 1;
        const off = Math.sin(Math.PI * e) * bend;
        c.x = x0 + dx * e + (-dy / L) * off;
        c.y = y0 + dy * e + (dx / L) * off;
        if (o.onStep) o.onStep();
      }
      const p = get();
      c.x = p.x;
      c.y = p.y;
      if (o.onStep) o.onStep();
    }

    *click(c) {
      c.press = 1;
      const sp = this.scr(c);
      if (this.view) this.view.emitRipple(sp.x, sp.y);
      if (this.sfx) this.sfx.press(sp.x, this.vp.vw);
      yield* this.wait(0.07);
    }

    *type(it, c) {
      const N = it.total;
      const k = clamp(50 / Math.max(1, N), 0.04, 0.52);
      let budget = 0;
      let i = it.shown;
      while (i < N) {
        budget += (yield) * this.tempo;
        while (i < N && budget > 0) {
          const ch = it.seq[i];
          let d = rand(0.008, 0.022);
          if (ch === " ") d += rand(0, 0.014);
          if (ch === "\n") d += 0.045;
          if (Math.random() < 0.015) d += rand(0.03, 0.07);
          budget -= d * k;
          i++;
        }
        if (c && this.sfx && i > it.shown) this.sfx.key(this.scr(c).x, this.vp.vw, c.id, i - it.shown, /\s/.test(it.seq.slice(it.shown, i)) ? 1 : 0);
        it.shown = i;
        bump(it);
      }
    }

    *idle() {
      for (;;) yield;
    }

    *leave(c, toBottomRight = false) {
      if (toBottomRight) {
        const ox = rand(68, 130);
        const oy = rand(68, 130);
        const prev = { x: c.x, y: c.y };
        yield* this.moveTo(
          c,
          () => {
            const vp = this.vp;
            return this.fromViewport(vp.ox + vp.vw + ox, vp.oy + vp.vh + oy);
          },
          {
            speed: 1.8,
            onStep: () => {
              const dx = c.x - prev.x;
              const dy = c.y - prev.y;
              if (Math.hypot(dx, dy) > 0.3) {
                const targetAngle = (Math.atan2(dy, dx) * 180) / Math.PI + 128;
                const d = ((((targetAngle - c.angle + 540) % 360) + 360) % 360) - 180;
                c.angle += d * 0.25;
              }
              prev.x = c.x;
              prev.y = c.y;
            },
          },
        );
        return;
      }
      const right = c.x > this.vp.sx + this.vp.vw / 2;
      yield* this.moveTo(
        c,
        () => {
          const vp = this.vp;
          return this.fromViewport(right ? vp.ox + vp.vw + 60 : vp.ox - 60, c.y - this.viewTop + vp.oy);
        },
        { speed: 0.8 },
      );
    }

    run(c, t) {
      const s = t.spec;
      switch (s.type) {
        case "rect":
          return this.drawBox(c, s.it, false);
        case "image":
          return this.drawBox(c, s.it, true);
        case "line":
          return this.drawLine(c, s.it);
        case "text":
          return this.drawText(c, s.it, s.snap || null, !!s.grow);
        case "guide":
          return this.dragGuide(c, s.g);
        case "dup":
          return this.duplicate(c, s.g, s.k);
        case "edit":
          return this.editText(c, s.it);
        case "restyle":
        case "swap":
          return this.restyle(c, s.it);
      }
      return this.wait(0.1);
    }

    // Where a drag should end so a huge box doesn't drag the cursor off-screen.
    dragEnd(c, it) {
      const vp = this.vp;
      const screen = c.sticky;
      const right = screen ? vp.ox + vp.vw : vp.sx + vp.vw;
      const bot = screen ? vp.oy + vp.vh : this.viewBot;
      const x = it.x + it.w > right - 16 ? Math.max(it.x + Math.min(it.w, 40), right - 30) : it.x + it.w;
      const y = it.y + it.h > bot - 16 ? Math.max(it.y + Math.min(it.h, 40), bot - 40) : it.y + it.h;
      return { x: Math.min(x, it.x + it.w), y: Math.min(y, it.y + it.h) };
    }

    *drawBox(c, it, isImg) {
      c.shape = this.view && this.view.glassConfig && this.view.glassConfig.showCrossCursor === false ? "arrow" : "cross";
      yield* this.moveTo(c, { x: it.x, y: it.y });
      c.press = 1;
      if (this.view) {
        const sp = this.scr(c);
        this.view.emitRipple(sp.x, sp.y);
      }
      it.vis = true;
      if (it.big) it.styled = true;
      it.draw = { w: 0, h: 0 };
      bump(it);
      c.ov = () => [this.selection(it)];
      const end = this.dragEnd(c, it);
      let lastRw = -1;
      let lastRh = -1;
      yield* this.moveTo(c, end, {
        speed: 0.75,
        drag: true,
        bend: 0,
        onStep: () => {
          const nw = Math.max(0, c.x - it.x);
          const nh = Math.max(0, c.y - it.y);
          it.draw = { w: nw, h: nh };
          const rw = Math.round(nw);
          const rh = Math.round(nh);
          if (rw !== lastRw || rh !== lastRh) {
            lastRw = rw;
            lastRh = rh;
            bump(it);
          }
        },
      });
      if (end.x < it.x + it.w - 0.5 || end.y < it.y + it.h - 0.5) {
        const w0 = it.draw.w;
        const h0 = it.draw.h;
        let k = 0;
        while (k < 1) {
          k = Math.min(1, k + ((yield) * this.tempo) / 0.5);
          const e = easeOut(k);
          it.draw = { w: w0 + (it.w - w0) * e, h: h0 + (it.h - h0) * e };
          bump(it);
        }
      }
      it.draw = null;
      bump(it);
      c.shape = "arrow";
      yield* this.wait(rand(0.18, 0.3));
      it.styled = true;
      bump(it);
      this.sfxPlace(isImg ? "image" : "rect", it);
      yield* this.wait(isImg ? 0.5 : 0.35);
      c.ov = null;
      it.done = true;
      bump(it);
    }

    *drawLine(c, it) {
      c.shape = this.view && this.view.glassConfig && this.view.glassConfig.showPenCursor === false ? "arrow" : "pen-add";
      yield* this.moveTo(c, it.pts[0]);
      yield* this.click(c);
      it.vis = true;
      it.edit = true;
      it.placed = 1;
      it.owner = c;
      bump(it);
      this.editLines.add(it);
      c.shape = this.view && this.view.glassConfig && this.view.glassConfig.showPenCursor === false ? "arrow" : "pen";
      for (let i = 1; i < it.pts.length; i++) {
        yield* this.moveTo(c, it.pts[i], { bend: rand(-0.03, 0.03) });
        yield* this.click(c);
        it.placed = i + 1;
        bump(it);
        yield* this.wait(rand(0.04, 0.12));
      }
      it.owner = null;
      bump(it);
      yield* this.moveTo(c, { x: c.x + rand(14, 30), y: c.y + rand(10, 24) }, { speed: 1.4 });
      yield* this.wait(0.3);
      it.edit = false;
      this.editLines.delete(it);
      it.done = true;
      bump(it);
      this.sfxPlace("line", it);
    }

    *drawText(c, it, guide, grow) {
      if (guide) {
        if (guide.axis === "x") {
          it.dx = rand(28, 64);
          it.dy = rand(-8, 8);
        } else {
          it.dx = rand(-8, 8);
          it.dy = rand(18, 34) * (Math.random() < 0.5 ? -1 : 1);
        }
      }
      if (grow) it.scale = Math.min(1, 18 / it.fs);
      const b0 = this.bounds(it);
      c.shape = "cross";
      yield* this.moveTo(c, { x: b0.x, y: b0.y });
      const lineH = Math.min(b0.h, it.lh * it.scale);
      if (b0.w < 140 && it.tb.h < it.lh * 1.6) {
        yield* this.click(c);
      } else {
        c.press = 1;
        const ghost = { x: b0.x, y: b0.y, w: 0, h: 0 };
        c.ov = () => [{ t: "box", b: ghost, handles: true, badge: `${Math.round(ghost.w)} × ${Math.round(ghost.h)}`, rulerLines: true }];
        yield* this.moveTo(
          c,
          { x: b0.x + b0.w, y: b0.y + lineH },
          {
            speed: 0.9,
            drag: true,
            bend: 0,
            onStep: () => {
              ghost.w = Math.max(0, c.x - b0.x);
              ghost.h = Math.max(0, c.y - b0.y);
            },
          },
        );
      }
      it.vis = true;
      it.editing = true;
      it.shown = 0;
      bump(it);
      c.shape = "ibeam";
      c.ov = () => [{ t: "box", b: this.bounds(it) }];
      yield* this.moveTo(c, { x: c.x + rand(-30, 10), y: c.y + rand(10, 30) }, { speed: 1.5 });
      yield* this.type(it, c);
      yield* this.wait(0.12);
      it.editing = false;
      bump(it);
      this.sfxPlace("text", it);
      c.shape = "arrow";
      c.ov = () => [this.selection(it)];
      if (grow) {
        const steps = [24, 32, 40, 48, 56, 64, 72, 88, 104].filter((s) => s < it.fs && s > 18);
        let k = 0;
        for (const s of [...steps, it.fs]) {
          yield* this.wait(0.06);
          it.scale = s / it.fs;
          bump(it);
          if (this.sfx) this.sfx.grow(k++, this.scr(c).x, this.vp.vw);
        }
        it.scale = 1;
        bump(it);
        yield* this.wait(0.15);
      }
      if (guide) {
        // give the guide a moment to land; never block a cursor on it
        let waited = 0;
        while (guide.task.state !== "done" && waited < 1.6) waited += (yield) * this.tempo;
        if (guide.task.state !== "done") guide = null;
      }
      if (guide) {
        const u = this.bounds(it);
        const a = { x: u.x + Math.min(u.w * 0.4, 60) + rand(-6, 6), y: u.y + Math.min(u.h * 0.5, 22) };
        yield* this.moveTo(c, a);
        c.press = 1;
        const p = { x: a.x - it.dx, y: a.y - it.dy };
        const m = {
          x: p.x + (guide.axis === "x" ? -rand(2, 5) : rand(-6, 6)),
          y: p.y + (guide.axis === "y" ? -rand(2, 5) : rand(-3, 3)),
        };
        const drag = () => {
          let h = c.x - p.x;
          let v = c.y - p.y;
          if (guide.axis === "x" && Math.abs(h) < 9) {
            if (h !== 0 && it.dx !== 0) {
              if (guide.flash < 0.5 && this.sfx) this.sfx.snap(this.scr(c).x, this.vp.vw);
              guide.flash = 1;
            }
            h = 0;
          }
          if (guide.axis === "y" && Math.abs(v) < 9) {
            if (v !== 0 && it.dy !== 0) {
              if (guide.flash < 0.5 && this.sfx) this.sfx.snap(this.scr(c).x, this.vp.vw);
              guide.flash = 1;
            }
            v = 0;
          }
          it.dx = h;
          it.dy = v;
          bump(it);
        };
        yield* this.moveTo(c, m, { speed: 0.6, drag: true, onStep: drag });
        yield* this.wait(0.1);
        yield* this.moveTo(c, p, { speed: 2, onStep: drag });
        it.dx = 0;
        it.dy = 0;
        bump(it);
        yield* this.wait(0.25);
      } else if (it.dx || it.dy) {
        const dx0 = it.dx;
        const dy0 = it.dy;
        let k = 0;
        while (k < 1) {
          k = Math.min(1, k + ((yield) * this.tempo) / 0.3);
          const e = easeInOut(k);
          it.dx = dx0 * (1 - e);
          it.dy = dy0 * (1 - e);
          bump(it);
        }
        yield* this.wait(0.15);
      } else yield* this.wait(0.2);
      c.ov = null;
      it.done = true;
      bump(it);
    }

    *dragGuide(c, g) {
      this.rulers.want++;
      try {
        const r = rand(-0.15, 0.15);
        const from = () => {
          const vp = this.vp;
          return g.axis === "x"
            ? this.fromViewport(vp.ox + 10, vp.oy + vp.vh * (0.45 + r))
            : this.fromViewport(vp.ox + vp.vw * 0.3 + r * 200, vp.oy + 10);
        };
        c.shape = "arrow";
        yield* this.moveTo(c, from);
        while (this.rulers.t < 0.95) yield;
        yield* this.moveTo(c, from, { speed: 3 });
        c.press = 1;
        c.shape = g.axis === "x" ? "ew" : "ns";
        g.vis = true;
        g.dragging = true;
        g.op = 1;
        const upd = () => {
          g.cur = g.axis === "x" ? c.x : c.y;
        };
        upd();
        const to = () => {
          const s = from();
          return g.axis === "x" ? { x: g.pos, y: s.y + 40 } : { x: s.x + 30, y: g.pos };
        };
        yield* this.moveTo(c, to, { speed: 0.55, drag: true, onStep: upd });
        g.cur = g.pos;
        g.dragging = false;
        if (this.sfx) {
          const p = this.scr(c);
          this.sfx.place("guide", p.x, p.y, 1, 1, this.vp.vw, this.vp.vh, 0);
        }
        c.shape = "arrow";
        yield* this.wait(0.25);
      } finally {
        this.rulers.want--;
      }
    }

    *duplicate(c, g, k) {
      const dst = g.dst[k];
      let src = g.src;
      const cand = [g.src, ...g.dst.filter((d) => d.task.state === "done")];
      const dd = (a) => Math.hypot(a.box.x - dst.box.x, a.box.y - dst.box.y);
      for (const s of cand) if (dd(s) < dd(src)) src = s;
      const sb = this.unionBounds(src.items);
      c.shape = "arrow";
      const u = { x: sb.x + Math.min(sb.w * 0.45, 70) + rand(-8, 8), y: sb.y + Math.min(sb.h * 0.45, 30) + rand(-4, 4) };
      yield* this.moveTo(c, u);
      yield* this.click(c);
      c.ov = () => [{ t: "box", b: sb, handles: true, badge: `${Math.round(sb.w)} × ${Math.round(sb.h)}` }];
      yield* this.wait(rand(0.15, 0.3));
      c.shape = "dup";
      yield* this.wait(0.12);
      c.press = 1;
      const ox = src.box.x - dst.box.x;
      const oy = src.box.y - dst.box.y;
      for (const it of dst.items) {
        it.vis = true;
        it.mode = "master";
        it.dx = ox;
        it.dy = oy;
        if (it.kind === "rect" || it.kind === "image") {
          it.styled = true;
          it.draw = null;
        }
        if (it.kind === "line") {
          it.placed = it.pts.length;
        }
        bump(it);
      }
      const m = { x: u.x - ox, y: u.y - oy };
      c.ov = () => {
        const cb = this.unionBounds(dst.items);
        const h = [
          { t: "box", b: sb, color: "red" },
          { t: "box", b: cb, color: "red" },
        ];
        const sp = this.spacing(sb, cb);
        if (sp) h.push(sp);
        return h;
      };
      yield* this.moveTo(c, m, {
        speed: 0.6,
        drag: true,
        onStep: () => {
          for (const it of dst.items) {
            it.dx = ox + (c.x - u.x);
            it.dy = oy + (c.y - u.y);
            bump(it);
          }
        },
      });
      this.sfxPlace("dup", dst.items[0], this.unionBounds(dst.items));
      for (const it of dst.items) {
        it.dx = 0;
        it.dy = 0;
        it.settle = true;
        if (!it.editTask) it.mode = "own";
        if (it.kind === "text" && it.mode === "own") it.shown = it.total;
        bump(it);
      }
      yield* this.wait(0.1);
      c.shape = "arrow";
      c.ov = () => {
        const cb = this.unionBounds(dst.items);
        return [{ t: "box", b: cb, handles: true, badge: `${Math.round(cb.w)} × ${Math.round(cb.h)}` }];
      };
      yield* this.wait(0.35);
      for (const it of dst.items)
        if (!it.editTask) {
          it.done = true;
          bump(it);
        }
    }

    spacing(a, b) {
      const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      if (oy > 0) {
        const y = Math.max(a.y, b.y) + oy / 2;
        const [l, r] = a.x < b.x ? [a, b] : [b, a];
        const gap = r.x - (l.x + l.w);
        if (gap > 0) return { t: "measure", a: { x: l.x + l.w, y }, b: { x: r.x, y }, label: String(Math.round(gap)) };
      } else if (ox > 0) {
        const x = Math.max(a.x, b.x) + ox / 2;
        const [t, btm] = a.y < b.y ? [a, b] : [b, a];
        const gap = btm.y - (t.y + t.h);
        if (gap > 0) return { t: "measure", a: { x, y: t.y + t.h }, b: { x, y: btm.y }, label: String(Math.round(gap)) };
      }
      return null;
    }

    *editText(c, it) {
      c.shape = "arrow";
      const b = this.bounds(it);
      yield* this.moveTo(c, { x: b.x + Math.min(b.w * 0.5, 50) + rand(-5, 5), y: b.y + Math.min(it.lh, b.h) * 0.55 });
      yield* this.click(c);
      yield* this.wait(0.08);
      yield* this.click(c);
      it.selAll = true;
      it.editing = true;
      bump(it);
      c.shape = "ibeam";
      c.ov = () => [{ t: "box", b: this.bounds(it) }];
      yield* this.wait(rand(0.2, 0.35));
      it.mode = "own";
      it.selAll = false;
      it.shown = 0;
      bump(it);
      yield* this.type(it, c);
      yield* this.wait(0.12);
      it.editing = false;
      bump(it);
      c.shape = "arrow";
      c.ov = () => [this.selection(it)];
      this.sfxPlace("edit", it);
      yield* this.wait(0.3);
      c.ov = null;
      it.done = true;
      bump(it);
    }

    *restyle(c, it) {
      c.shape = "arrow";
      const b = this.bounds(it);
      yield* this.moveTo(c, { x: b.x + Math.min(b.w * 0.5, 60) + rand(-6, 6), y: b.y + Math.min(b.h * 0.5, 30) + rand(-4, 4) });
      yield* this.click(c);
      c.ov = () => [this.selection(it)];
      yield* this.wait(rand(0.15, 0.3));
      it.mode = "own";
      bump(it);
      this.sfxPlace(it.kind === "image" ? "image" : "restyle", it);
      yield* this.wait(0.4);
      c.ov = null;
      it.done = true;
      bump(it);
    }
  }

  // ------------------------------------------------------------------ sound

  // A glass piano in E. Every finished piece of the page plays one note of the
  // E major pentatonic, quantized to a soft 16th-note grid, so a busy swarm comes
  // out as a generative melody: big sections low, small things high, pitch rising
  // left to right, panned to where the cursor is. Typing and clicks are quiet
  // paper ticks underneath. All synthesized; no audio files.
  let musicPref = window.__swarmGlassConfig && typeof window.__swarmGlassConfig.musicOn === "boolean" ? window.__swarmGlassConfig.musicOn : true;
  let typingPref = window.__swarmGlassConfig && typeof window.__swarmGlassConfig.typingOn === "boolean" ? window.__swarmGlassConfig.typingOn : true;
  const MUSIC_ICON = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 12.5V4.2l7-1.7v8.3"/><circle cx="4.2" cy="12.5" r="1.8"/><circle cx="11.2" cy="10.8" r="1.8"/></svg>';
  const KEY_ICON = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="1.8" y="3.5" width="12.4" height="9" rx="2"/><path d="M4.5 6.8h1M7.5 6.8h1M10.5 6.8h1M5 9.8h6"/></svg>';

  class Sound {
    constructor(opts = {}) {
      const bootMuted = !!window.__swarmBootMode && !(window.__swarmBootConfig && window.__swarmBootConfig.soundOn);
      this.musicOn = bootMuted ? false : (typeof opts.musicOn === "boolean" ? opts.musicOn : musicPref);
      this.typingOn = bootMuted ? false : (typeof opts.typingOn === "boolean" ? opts.typingOn : typingPref);
      this.soundPack = typeof opts.soundPack === "string" ? opts.soundPack : ((window.__swarmGlassConfig && window.__swarmGlassConfig.soundPack) || "groove");
      this.musicVol = typeof opts.musicVol === "number" ? opts.musicVol : ((window.__swarmGlassConfig && typeof window.__swarmGlassConfig.musicVol === "number") ? window.__swarmGlassConfig.musicVol : 0.85);
      this.typingVol = typeof opts.typingVol === "number" ? opts.typingVol : ((window.__swarmGlassConfig && typeof window.__swarmGlassConfig.typingVol === "number") ? window.__swarmGlassConfig.typingVol : 0.95);
      this.customMusicUrl = typeof opts.customMusicUrl === "string" ? opts.customMusicUrl : ((window.__swarmGlassConfig && window.__swarmGlassConfig.customMusicUrl) || "");
      this.customTypingUrl = typeof opts.customTypingUrl === "string" ? opts.customTypingUrl : ((window.__swarmGlassConfig && window.__swarmGlassConfig.customTypingUrl) || "");
      this.engine = null;
      this._recEngine = null;
      this._recMode = false;
      this._port = null;
      this._offscreenActive = false;
      this._offscreenBlocked = false;
      this._closedForGood = false;
      this._reconnectT = null;
    }

    init() {
      if (typeof chrome !== "undefined" && chrome.runtime && typeof chrome.runtime.connect === "function") {
        try {
          if (typeof chrome.runtime.sendMessage === "function") {
            chrome.runtime.sendMessage({ type: "swarm:ensure-audio" }).catch(() => {});
          }
          const port = chrome.runtime.connect({ name: "swarm-audio" });
          this._port = port;
          this._offscreenActive = true;
          this._offscreenBlocked = false;
          port.onMessage.addListener((msg) => {
            if (msg && msg.type === "state") {
              this._offscreenBlocked = !!msg.blocked;
            }
          });
          port.onDisconnect.addListener(() => {
            this._port = null;
            this._offscreenActive = false;
            if (!this._closedForGood) this._scheduleReconnect();
          });
          port.postMessage({
            cmd: "init",
            musicOn: this.musicOn,
            typingOn: this.typingOn,
            soundPack: this.soundPack,
            musicVol: this.musicVol,
            typingVol: this.typingVol,
            customMusicUrl: this.customMusicUrl,
            customTypingUrl: this.customTypingUrl,
          });
          return true;
        } catch (_) {
          this._port = null;
          this._offscreenActive = false;
        }
      }
      if (this.engine) {
        this.engine.resume();
        return true;
      }
      if (typeof globalThis.LiquidGlassGroove !== "function") return false;
      this.engine = new LiquidGlassGroove({
        musicOn: this.musicOn,
        typingOn: this.typingOn,
        soundPack: this.soundPack,
        musicVol: this.musicVol,
        typingVol: this.typingVol,
        customMusicUrl: this.customMusicUrl,
        customTypingUrl: this.customTypingUrl,
      });
      return this.engine.init();
    }

    _scheduleReconnect() {
      if (this._reconnectT) return;
      this._reconnectT = setTimeout(() => {
        this._reconnectT = null;
        if (this._closedForGood || this._port) return;
        try {
          if (typeof chrome !== "undefined" && chrome.runtime && typeof chrome.runtime.sendMessage === "function") {
            const pr = chrome.runtime.sendMessage({ type: "swarm:ensure-audio" });
            if (pr && typeof pr.then === "function") {
              pr.then(() => {
                if (this._closedForGood || this._port) return;
                this.init();
                this.resume();
                if (this.musicOn) this.setMusic(true);
                if (this.typingOn) this.setTyping(true);
              }).catch(() => {});
            } else this.init();
          } else this.init();
        } catch (_) {}
      }, 60);
    }

    enterRecordAudio() {
      if (this._recMode && this._recEngine) return this._recEngine.getMediaStream();
      if (this.engine && typeof this.engine.getMediaStream === "function") {
        this.engine.resume();
        return this.engine.getMediaStream();
      }
      if (typeof globalThis.LiquidGlassGroove !== "function") return null;
      const eng = new LiquidGlassGroove({
        musicOn: this.musicOn,
        typingOn: this.typingOn,
        soundPack: this.soundPack,
        musicVol: this.musicVol,
        typingVol: this.typingVol,
        customMusicUrl: this.customMusicUrl,
        customTypingUrl: this.customTypingUrl,
      });
      if (!eng.init()) return null;
      this._recEngine = eng;
      this._recMode = true;
      if (this._offscreenActive && this._port) {
        this._send({ cmd: "setMusic", on: false });
        this._send({ cmd: "setTyping", on: false });
      }
      if (this.musicOn) eng.start();
      return eng.getMediaStream();
    }

    exitRecordAudio(restoreOffscreen = true, resumeGroove = true) {
      if (!this._recMode) return;
      this._recMode = false;
      const eng = this._recEngine;
      this._recEngine = null;
      if (eng) {
        eng.close(0.1);
        if (eng.ctx && typeof eng.ctx.close === "function") {
          setTimeout(() => eng.ctx.close().catch(() => {}), 250);
        }
      }
      if (restoreOffscreen && this._offscreenActive && this._port) {
        this._send({ cmd: "setMusic", on: this.musicOn });
        this._send({ cmd: "setTyping", on: this.typingOn });
        if (resumeGroove && this.musicOn) this._send({ cmd: "start" });
      }
    }

    _send(msg) {
      if (this._offscreenActive && this._port) {
        try {
          this._port.postMessage(msg);
          return true;
        } catch (_) {}
      }
      return false;
    }

    setMusic(on) {
      this.musicOn = musicPref = !!on;
      if (this._recMode && this._recEngine) {
        this._recEngine.setMusic(this.musicOn);
        return;
      }
      if (this._send({ cmd: "setMusic", on: this.musicOn })) return;
      if (this.engine) this.engine.setMusic(this.musicOn);
    }

    setTyping(on) {
      this.typingOn = typingPref = !!on;
      if (this._recMode && this._recEngine) {
        this._recEngine.setTyping(this.typingOn);
        return;
      }
      if (this._send({ cmd: "setTyping", on: this.typingOn })) return;
      if (this.engine) this.engine.setTyping(this.typingOn);
    }

    setSoundPack(pack) {
      this.soundPack = pack || "groove";
      // 切到内置风格时清掉自定义音源缓冲：否则旧的 _customMusicBuf 会被所有风格误用（导入音效包 bug）
      if (this.soundPack !== "custom") this.setCustomAudio({ customMusicUrl: "", customTypingUrl: "" });
      if (this._recMode && this._recEngine && typeof this._recEngine.setSoundPack === "function") {
        this._recEngine.setSoundPack(this.soundPack);
        return;
      }
      if (this._send({ cmd: "setSoundPack", pack: this.soundPack })) return;
      if (this.engine && typeof this.engine.setSoundPack === "function") this.engine.setSoundPack(this.soundPack);
    }

    setVolumes(musicVol, typingVol) {
      if (typeof musicVol === "number") this.musicVol = musicVol;
      if (typeof typingVol === "number") this.typingVol = typingVol;
      if (this._recMode && this._recEngine && typeof this._recEngine.setVolumes === "function") {
        this._recEngine.setVolumes(this.musicVol, this.typingVol);
        return;
      }
      if (this._send({ cmd: "setVolumes", musicVol: this.musicVol, typingVol: this.typingVol })) return;
      if (this.engine && typeof this.engine.setVolumes === "function") this.engine.setVolumes(this.musicVol, this.typingVol);
    }

    setCustomAudio(urls = {}) {
      if (typeof urls.customMusicUrl === "string") this.customMusicUrl = urls.customMusicUrl;
      if (typeof urls.customTypingUrl === "string") this.customTypingUrl = urls.customTypingUrl;
      const msg = { cmd: "setCustomAudio", customMusicUrl: this.customMusicUrl, customTypingUrl: this.customTypingUrl };
      if (this._recMode && this._recEngine && typeof this._recEngine.setCustomAudio === "function") {
        this._recEngine.setCustomAudio(msg);
        return;
      }
      if (this._send(msg)) return;
      if (this.engine && typeof this.engine.setCustomAudio === "function") this.engine.setCustomAudio(msg);
    }

    setOn(on) {
      this.setMusic(on);
      this.setTyping(on);
    }

    resume() {
      if (this._recMode && this._recEngine) {
        this._recEngine.resume();
        return;
      }
      if (this._send({ cmd: "resume" })) return;
      if (this.engine) this.engine.resume();
    }

    get blocked() {
      if (this._recMode && this._recEngine) return this._recEngine.blocked;
      if (this._offscreenActive) return this._offscreenBlocked;
      return this.engine ? this.engine.blocked : false;
    }

    get anyOn() {
      return this.musicOn || this.typingOn;
    }

    log(fn, args) {
      if (Array.isArray(window.__swarmSfxLog)) window.__swarmSfxLog.push({ t: performance.now() / 1000, fn, args });
    }

    key(x, vw, id, n = 1, space = 0) {
      this.log("key", [x, vw, id, n, space]);
      if (this._recMode && this._recEngine) {
        this._recEngine.key(x, vw, id, n, space);
        return;
      }
      if (this._offscreenActive && this._port) {
        if (this.typingOn) this._send({ cmd: "key", id, x, vw, n, space });
        return;
      }
      if (this.engine) this.engine.key(x, vw, id, n, space);
    }

    press(x, vw) {
      this.log("press", [x, vw]);
      if (this._recMode && this._recEngine) {
        this._recEngine.press(x, vw);
        return;
      }
      if (this._offscreenActive && this._port) {
        if (this.typingOn) this._send({ cmd: "press", x, vw });
        return;
      }
      if (this.engine) this.engine.press(x, vw);
    }

    place(kind, x, y, w, h, vw, vh, fs) {
      this.log("place", [kind, x, y, w, h, vw, vh, fs]);
      if (this._recMode && this._recEngine) {
        this._recEngine.place(kind, x, y, w, h, vw, vh, fs);
        return;
      }
      if (this._offscreenActive && this._port) {
        if (this.musicOn || this.typingOn) this._send({ cmd: "place", kind, x, y, w, h, vw, vh, fs });
        return;
      }
      if (this.engine) this.engine.place(kind, x, y, w, h, vw, vh, fs);
    }

    grow(step, x, vw) {
      this.log("grow", [step, x, vw]);
      if (this._recMode && this._recEngine) {
        this._recEngine.grow(step, x, vw);
        return;
      }
      if (this._offscreenActive && this._port) {
        if (this.typingOn) this._send({ cmd: "grow", step, x, vw });
        return;
      }
      if (this.engine) this.engine.grow(step, x, vw);
    }

    snap(x, vw) {
      this.log("snap", [x, vw]);
      if (this._recMode && this._recEngine) {
        this._recEngine.snap(x, vw);
        return;
      }
      if (this._offscreenActive && this._port) {
        if (this.typingOn || this.musicOn) this._send({ cmd: "snap", x, vw });
        return;
      }
      if (this.engine) this.engine.snap(x, vw);
    }

    intro() {
      this.log("intro", []);
      if (this._recMode && this._recEngine) {
        this._recEngine.intro();
        return;
      }
      if (this._offscreenActive && this._port) {
        if (this.musicOn) this._send({ cmd: "intro" });
        return;
      }
      if (this.engine) this.engine.intro();
    }

    start() {
      this.log("start", []);
      if (this._recMode && this._recEngine) {
        this._recEngine.start();
        return;
      }
      if (this._offscreenActive && this._port) {
        if (this.musicOn) this._send({ cmd: "start" });
        return;
      }
      if (this.engine) this.engine.start();
    }

    finale() {
      this.log("finale", []);
      if (this._recMode && this._recEngine) {
        this._recEngine.finale();
        return;
      }
      if (this._offscreenActive && this._port) {
        if (this.musicOn) this._send({ cmd: "finale" });
        return;
      }
      if (this.engine) this.engine.finale();
    }

    release() {
      this.log("release", []);
      if (this._recMode && this._recEngine) {
        this._recEngine.release();
        return;
      }
      if (this._offscreenActive && this._port) {
        if (this.musicOn) this._send({ cmd: "release" });
        return;
      }
      if (this.engine) this.engine.release();
    }

    getEnergy() {
      if (this._recMode && this._recEngine && typeof this._recEngine.getEnergy === "function") {
        const re = this._recEngine.getEnergy();
        if (re && re.level > 0.03) return re;
      }
      if (this.engine && typeof this.engine.getEnergy === "function" && !this._offscreenActive) {
        const ee = this.engine.getEnergy();
        if (ee && ee.level > 0.03) return ee;
      }
      // Offscreen 独立音频文档或页面 AudioContext 未解锁时，按当前风格 BPM 合成低延迟节拍包络驱动视觉涟漪（按拍号锁边沿，绝不漏拍）
      if (!this.musicOn && !this.typingOn) return { level: 0, bass: 0, beat: 0 };
      const bpm = this.soundPack === "upstream" ? 104 : this.soundPack === "lofi" ? 96 : 128;
      const beatsTotal = (performance.now() / 1000) * (bpm / 60);
      const beatIdx = Math.floor(beatsTotal);
      const phase = beatsTotal - beatIdx;
      const isNewBeat = beatIdx !== this._lastBeatIdx;
      if (isNewBeat) this._lastBeatIdx = beatIdx;
      const pulse = Math.pow(Math.max(0, 1 - phase * 2.4), 1.8);
      const vol = this.musicOn ? Math.max(0.35, this.musicVol) : Math.max(0.3, this.typingVol * 0.7);
      const level = clamp((0.26 + pulse * 0.74) * vol, 0, 1);
      return { level, bass: clamp((0.3 + pulse * 0.7) * vol, 0, 1), beat: isNewBeat || phase < 0.14 ? Math.max(0.65, pulse) : 0 };
    }

    close(after = 0) {
      this._closedForGood = true;
      if (this._reconnectT) { clearTimeout(this._reconnectT); this._reconnectT = null; }
      const fade = Math.max(0.05, after);
      this.exitRecordAudio(false, false);
      if (this._port) {
        const p = this._port;
        this._port = null;
        this._offscreenActive = false;
        try {
          p.postMessage({ cmd: "close", fade });
          setTimeout(() => { try { p.disconnect(); } catch (_) {} }, (after + 0.25) * 1000);
        } catch (_) {}
      }
      if (this.engine) {
        const eng = this.engine;
        this.engine = null;
        eng.close(fade);
        if (eng.ctx && typeof eng.ctx.close === "function") {
          setTimeout(() => eng.ctx.close().catch(() => {}), (fade + 0.2) * 1000);
        }
      }
    }
  }

  // -------------------------------------------------------------------- app

  class App {
    constructor() {
      this.dead = false;
      this.t0 = performance.now();
      this.tour = false;
      this.tourV = 0;
      this.tourAcc = 0;
      this.speed = clamp(Number(speedMemory) || 0.5, 0.1, 5); // 默认 0.5×；跨「重构」沿用用户上次选择
      this.complete = false;
      this.timing = {};
      this.hudHidden = false;
      this.recording = false;
      this.recState = null;
      this.freePlay = false;
      this.menuOpen = false;
      this.menuTab = "basic";
      this.recordShowHud = !!(window.__swarmGlassConfig && window.__swarmGlassConfig.recordShowHud);
      this.recordAutoScroll = window.__swarmGlassConfig ? window.__swarmGlassConfig.recordAutoScroll !== false : true;
    }

    setMenuTab(tab) {
      this.menuTab = tab === "adv" ? "adv" : "basic";
      const hr = this.view && (this.view.hudRoot || this.view.root);
      if (!hr) return;
      hr.querySelectorAll('[data-a="tab"]').forEach((b) => b.classList.toggle("on", b.dataset.v === this.menuTab));
      hr.querySelectorAll('[data-pane]').forEach((p) => {
        p.hidden = p.dataset.pane !== this.menuTab;
      });
    }

    resumeAudioSession() {
      if (!this.sfx) return;
      this.sfx.resume();
      this.sfx.setVolumes(this.sfx.musicVol, this.sfx.typingVol);
      if (this.sfx.musicOn) this.sfx.setMusic(true);
      if (this.sfx.typingOn) this.sfx.setTyping(true);
    }

    applyCustomPackText(rawText, filename = "") {
      if (!LG || typeof LG.parseCustomPack !== "function") return false;
      const parsed = LG.parseCustomPack(rawText, filename);
      const hr = this.view && (this.view.hudRoot || this.view.root);
      const note = hr && hr.querySelector('[data-a="pack-status"]');
      if (!parsed) {
        if (note) note.textContent = "导入失败：请提供合法的 W3C SVG 或标准 JSON 扩展包。";
        return false;
      }
      const cur = (this.view && this.view.glassConfig) || window.__swarmGlassConfig || {};
      const skins = Array.isArray(cur.savedSkins) ? [...cur.savedSkins] : [];
      const sounds = Array.isArray(cur.savedSoundPacks) ? [...cur.savedSoundPacks] : [];
      const patch = { customPackJson: rawText };
      const savedLabels = [];
      if (parsed.cursor && parsed.cursor.svg) {
        const idx = skins.findIndex((s) => s.name === parsed.name);
        const id = idx >= 0 ? skins[idx].id : `skin_${Date.now().toString(36)}`;
        const entry = { id, name: parsed.name, svg: parsed.cursor.svg, hotspot: parsed.cursor.hotspot || [5, 4] };
        if (idx >= 0) skins[idx] = entry;
        else skins.push(entry);
        patch.savedSkins = skins.slice(-16);
        patch.activeSkinId = id;
        patch.cursorStyle = "custom";
        savedLabels.push(`皮肤「${parsed.name}」`);
      }
      if (parsed.audio && (parsed.audio.musicUrl || parsed.audio.typingUrl)) {
        const idx = sounds.findIndex((p) => p.name === parsed.name);
        const id = idx >= 0 ? sounds[idx].id : `snd_${Date.now().toString(36)}`;
        const entry = {
          id,
          name: parsed.name,
          bpm: parsed.audio.bpm || 120,
          musicUrl: parsed.audio.musicUrl || "",
          typingUrl: parsed.audio.typingUrl || "",
        };
        if (idx >= 0) sounds[idx] = entry;
        else sounds.push(entry);
        patch.savedSoundPacks = sounds.slice(-16);
        patch.activeSoundPackId = id;
        patch.soundPack = "custom";
        patch.customMusicUrl = entry.musicUrl;
        patch.customTypingUrl = entry.typingUrl;
        savedLabels.push(`音效包「${parsed.name}」`);
      }
      const next = Object.assign({}, cur, patch);
      window.__swarmGlassConfig = next;
      if (this.view) this.view.applyGlassConfig(next);
      if (this.sfx && parsed.audio) {
        this.sfx.setSoundPack("custom");
        if (this.sfx.engine && typeof this.sfx.engine.setCustomBpm === "function" && parsed.audio.bpm) {
          this.sfx.engine.setCustomBpm(parsed.audio.bpm);
        }
        this.sfx.setCustomAudio({ customMusicUrl: parsed.audio.musicUrl || "", customTypingUrl: parsed.audio.typingUrl || "" });
      }
      this._persistAudio();
      this.renderMenuUI();
      if (note) note.textContent = `已导入并本地持久保存：${savedLabels.join(" + ")}`;
      return true;
    }

    selectSavedSkin(id) {
      const cur = (this.view && this.view.glassConfig) || window.__swarmGlassConfig || {};
      const skins = Array.isArray(cur.savedSkins) ? cur.savedSkins : [];
      const hit = skins.find((s) => s.id === id);
      if (!hit) return;
      const next = Object.assign({}, cur, { cursorStyle: "custom", activeSkinId: hit.id });
      window.__swarmGlassConfig = next;
      if (this.view) this.view.applyGlassConfig(next);
      this._persistAudio();
      this.renderMenuUI();
    }

    deleteSavedSkin(id) {
      const cur = (this.view && this.view.glassConfig) || window.__swarmGlassConfig || {};
      const skins = (Array.isArray(cur.savedSkins) ? cur.savedSkins : []).filter((s) => s.id !== id);
      const removingActive = cur.activeSkinId === id;
      const next = Object.assign({}, cur, {
        savedSkins: skins,
        activeSkinId: removingActive ? (skins[0] ? skins[0].id : "") : cur.activeSkinId,
        cursorStyle: removingActive && !skins.length ? "crystal" : cur.cursorStyle,
      });
      window.__swarmGlassConfig = next;
      if (this.view) this.view.applyGlassConfig(next);
      this._persistAudio();
      this.renderMenuUI();
    }

    selectSavedSoundPack(id) {
      const cur = (this.view && this.view.glassConfig) || window.__swarmGlassConfig || {};
      const sounds = Array.isArray(cur.savedSoundPacks) ? cur.savedSoundPacks : [];
      const hit = sounds.find((p) => p.id === id);
      if (!hit) return;
      const next = Object.assign({}, cur, {
        soundPack: "custom",
        activeSoundPackId: hit.id,
        customMusicUrl: hit.musicUrl || "",
        customTypingUrl: hit.typingUrl || "",
      });
      window.__swarmGlassConfig = next;
      if (this.view) this.view.applyGlassConfig(next);
      if (this.sfx) {
        this.sfx.setSoundPack("custom");
        if (this.sfx.engine && typeof this.sfx.engine.setCustomBpm === "function" && hit.bpm) {
          this.sfx.engine.setCustomBpm(hit.bpm);
        }
        this.sfx.setCustomAudio({ customMusicUrl: hit.musicUrl || "", customTypingUrl: hit.typingUrl || "" });
        if (this.sfx.blocked) this.sfx.resume();
      }
      this._persistAudio();
      this.renderMenuUI();
    }

    deleteSavedSoundPack(id) {
      const cur = (this.view && this.view.glassConfig) || window.__swarmGlassConfig || {};
      const sounds = (Array.isArray(cur.savedSoundPacks) ? cur.savedSoundPacks : []).filter((p) => p.id !== id);
      const removingActive = cur.activeSoundPackId === id;
      const next = Object.assign({}, cur, {
        savedSoundPacks: sounds,
        activeSoundPackId: removingActive ? "" : cur.activeSoundPackId,
        soundPack: removingActive ? "groove" : cur.soundPack,
        ...(removingActive ? { customMusicUrl: "", customTypingUrl: "" } : {}),
      });
      window.__swarmGlassConfig = next;
      if (this.view) this.view.applyGlassConfig(next);
      if (removingActive && this.sfx) {
        this.sfx.setSoundPack("groove");
        this.sfx.setCustomAudio({ customMusicUrl: "", customTypingUrl: "" });
      }
      this._persistAudio();
      this.renderMenuUI();
    }

    downloadSamplePack() {
      const json = (LG && LG.SAMPLE_PACK_JSON) || "{}";
      const blob = new Blob([json], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "liquid-glass-pack-sample.json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }

    toggleMenu(force) {
      this.menuOpen = typeof force === "boolean" ? force : !this.menuOpen;
      if (this.view && this.view.hudMenu) {
        this.view.hudMenu.hidden = !this.menuOpen;
        const mb = this.view.hud.querySelector('[data-a="more"]');
        if (mb) mb.classList.toggle("on", this.menuOpen);
        if (this.menuOpen) this.renderMenuUI();
      }
    }

    renderMenuUI() {
      const hr = this.view && (this.view.hudRoot || this.view.root);
      if (!hr) return;
      const cfg = (this.view && this.view.glassConfig) || window.__swarmGlassConfig || {};
      const pack = (this.sfx && this.sfx.soundPack) || cfg.soundPack || "groove";
      const packList = hr.querySelector('[data-list="pack"]');
      if (packList) {
        packList.querySelectorAll('[data-a="saved-sound"]').forEach((n) => n.remove());
        const savedSounds = Array.isArray(cfg.savedSoundPacks) ? cfg.savedSoundPacks : [];
        for (const sp of savedSounds) {
          const btn = document.createElement("button");
          btn.dataset.a = "saved-sound";
          btn.dataset.id = sp.id;
          { const pl = packNameLabel(sp.name); btn.textContent = pl.text; btn.classList.add(pl.cls); btn.title = sp.name + "（点击启用）"; btn.setAttribute("aria-label", sp.name); }
          btn.classList.toggle("on", pack === "custom" && cfg.activeSoundPackId === sp.id);
          packList.appendChild(btn);
        }
        packList.classList.toggle("has-extra", savedSounds.length > 0);
        const curSaved = packList.querySelector('[data-a="saved-sound"].on');
        if (curSaved) curSaved.scrollIntoView({ block: "nearest" });
      }
      hr.querySelectorAll('[data-a="pack"]').forEach((b) => {
        b.classList.toggle("on", b.dataset.v === pack);
      });
      const cs = cfg.cursorStyle || "crystal";
      const csList = hr.querySelector('[data-list="cstyle"]');
      if (csList) {
        csList.querySelectorAll('[data-a="saved-skin"]').forEach((n) => n.remove());
        const savedSkins = Array.isArray(cfg.savedSkins) ? cfg.savedSkins : [];
        for (const sk of savedSkins) {
          const btn = document.createElement("button");
          btn.dataset.a = "saved-skin";
          btn.dataset.id = sk.id;
          { const pl = packNameLabel(sk.name); btn.textContent = pl.text; btn.classList.add(pl.cls); btn.title = sk.name + "（点击启用）"; btn.setAttribute("aria-label", sk.name); }
          btn.classList.toggle("on", cs === "custom" && cfg.activeSkinId === sk.id);
          csList.appendChild(btn);
        }
        csList.classList.toggle("has-extra", savedSkins.length > 0);
        const curSkin = csList.querySelector('[data-a="saved-skin"].on');
        if (curSkin) curSkin.scrollIntoView({ block: "nearest" });
      }
      hr.querySelectorAll('[data-a="cstyle"]').forEach((b) => {
        b.classList.toggle("on", b.dataset.v === cs);
      });
      const setSlider = (el, val) => {
        if (!el) return;
        el.value = String(val);
        const mn = Number(el.min) || 0;
        const mx = Number(el.max) || 100;
        const pct = mx > mn ? ((Number(val) - mn) / (mx - mn)) * 100 : 0;
        el.style.setProperty("--pct", `${clamp(pct, 0, 100).toFixed(1)}%`);
      };
      const spEl = hr.querySelector('[data-a="speed"]');
      setSlider(spEl, this.speed);
      const spVal = hr.querySelector('[data-a="speed-val"]');
      if (spVal) spVal.textContent = String(Math.round(this.speed * 100) / 100) + "×";
      const mv = hr.querySelector('[data-a="mvol"]');
      const mvVal = hr.querySelector('[data-a="mvol-val"]');
      const mvPct = Math.round(((this.sfx ? this.sfx.musicVol : 0.85) || 0) * 100);
      setSlider(mv, mvPct);
      if (mvVal) mvVal.textContent = `${mvPct}%`;
      const tv = hr.querySelector('[data-a="tvol"]');
      const tvVal = hr.querySelector('[data-a="tvol-val"]');
      const tvPct = Math.round(((this.sfx ? this.sfx.typingVol : 0.95) || 0) * 100);
      setSlider(tv, tvPct);
      if (tvVal) tvVal.textContent = `${tvPct}%`;
      const den = (this.engine && this.engine.density) || getDensity(cfg);
      const cminEl = hr.querySelector('[data-a="cmin"]');
      const cminVal = hr.querySelector('[data-a="cmin-val"]');
      const cmaxEl = hr.querySelector('[data-a="cmax"]');
      const cmaxVal = hr.querySelector('[data-a="cmax-val"]');
      setSlider(cminEl, Math.min(120, den.min));
      if (cminVal) cminVal.textContent = String(den.min);
      setSlider(cmaxEl, Math.min(120, den.max));
      if (cmaxVal) cmaxVal.textContent = String(den.max);
      const cscaleEl = hr.querySelector('[data-a="cscale"]');
      const cscaleVal = hr.querySelector('[data-a="cscale-val"]');
      const csVal = clamp(typeof cfg.cursorScale === "number" ? cfg.cursorScale : 1.2, 0.7, 2.0);
      setSlider(cscaleEl, Math.round(csVal * 100));
      if (cscaleVal) cscaleVal.textContent = `${csVal.toFixed(2).replace(/\.?0+$/, "")}×`;
      const ripBtn = hr.querySelector('[data-a="ripples"]');
      if (ripBtn) ripBtn.classList.toggle("on", cfg.ripples !== false);
      const penBtn = hr.querySelector('[data-a="pen-cursor"]');
      if (penBtn) penBtn.classList.toggle("on", cfg.showPenCursor !== false);
      const crossBtn = hr.querySelector('[data-a="cross-cursor"]');
      if (crossBtn) crossBtn.classList.toggle("on", cfg.showCrossCursor !== false);
      const siBtn = hr.querySelector('[data-a="skip-intro"]');
      if (siBtn) siBtn.classList.toggle("on", !!cfg.skipIntro);
      const rsBtn = hr.querySelector('[data-a="rec-scroll"]');
      if (rsBtn) rsBtn.classList.toggle("on", !!this.recordAutoScroll);
      const savedWrap = hr.querySelector('[data-a="saved-packs"]');
      const note = hr.querySelector('[data-a="pack-status"]');
      const savedSkins = Array.isArray(cfg.savedSkins) ? cfg.savedSkins : [];
      const savedSounds = Array.isArray(cfg.savedSoundPacks) ? cfg.savedSoundPacks : [];
      if (savedWrap) {
        savedWrap.textContent = "";
        const addGroup = (label, items, mk) => {
          if (!items.length) return;
          const g = document.createElement("div"); g.className = "hm-saved-group";
          const cap = document.createElement("div"); cap.className = "hm-saved-cap";
          cap.textContent = label + "（" + items.length + "）";
          const list = document.createElement("div"); list.className = "hm-saved-list";
          for (const it of items) list.appendChild(mk(it));
          g.append(cap, list); savedWrap.appendChild(g);
        };
        addGroup("已存皮肤", savedSkins, (sk) => {
          const chip = document.createElement("span");
          chip.className = "hm-saved-chip" + (cs === "custom" && cfg.activeSkinId === sk.id ? " on" : "");
          const sel = document.createElement("button");
          sel.dataset.a = "saved-skin";
          sel.dataset.id = sk.id;
          { const pl = packNameLabel(sk.name); sel.textContent = `皮肤 · ${pl.text}`; sel.title = sk.name; }
          const del = document.createElement("button");
          del.className = "hm-del";
          del.dataset.a = "del-skin";
          del.dataset.id = sk.id;
          del.title = "删除此已保存皮肤";
          del.textContent = "×";
          chip.append(sel, del);
          return chip;
        });
        addGroup("已存音效包", savedSounds, (sp) => {
          const chip = document.createElement("span");
          chip.className = "hm-saved-chip" + (pack === "custom" && cfg.activeSoundPackId === sp.id ? " on" : "");
          const sel = document.createElement("button");
          sel.dataset.a = "saved-sound";
          sel.dataset.id = sp.id;
          { const pl = packNameLabel(sp.name); sel.textContent = `音效 · ${pl.text}`; sel.title = sp.name; }
          const del = document.createElement("button");
          del.className = "hm-del";
          del.dataset.a = "del-sound";
          del.dataset.id = sp.id;
          del.title = "删除此已保存音效包";
          del.textContent = "×";
          chip.append(sel, del);
          return chip;
        });
      }
      if (note) {
        if (savedSkins.length || savedSounds.length) {
          note.textContent = `已本地持久保存：${savedSkins.length} 套皮肤 · ${savedSounds.length} 套音效包（重启浏览器仍保留）`;
        } else {
          note.textContent = "导入的 SVG 光标皮肤与 JSON 音效包会自动持久化保存在本地数据中";
        }
      }
    }

    setFreePlay(on) {
      this.freePlay = !!on;
      if (this.view && this.view.host) this.view.host.style.setProperty("pointer-events", this.freePlay ? "auto" : "none", "important");
      const E = this.engine;
      if (!E) return;
      if (this.freePlay) {
        E.releasing = false;
        E.flocking = true;
        E.userDragBox = null;
        for (const c of E.cursors) {
          c.gen = null;
          c.follow = true;
          c.leaving = false;
        }
        const need = Math.max(8, Math.min(20, (E.density && E.density.intro) || 14));
        const vp = E.vp;
        while (E.cursors.length < need) {
          const p = E.fromViewport(vp.ox + rand(0.15, 0.85) * vp.vw, vp.oy + rand(0.15, 0.85) * vp.vh);
          const c = E.makeCursor(p.x, p.y, true);
          c.follow = true;
          E.cursors.push(c);
        }
        this._setStatus(
          innerWidth < 600
            ? [{ b: "自由模式" }, " 轻触爆发 · 拖拽框选 · 双击漩涡"]
            : [{ b: "自由模式" }, " 点击爆发 · 拖拽框选 · 右键/双击切换漩涡"]
        );
      } else {
        E.userDragBox = null;
        E.vortexMode = false;
        const peak = Math.max(E.peakActive || 0, E.cursors.filter((c) => !c.leaving).length);
        const secs = E.endTime && E.startTime ? (E.endTime - E.startTime).toFixed(1) : "0.0";
        this._setStatus([{ b: peak }, " 游标 · ", { b: `${secs}秒` }, " 重塑完成"]);
      }
      this.renderMenuUI();
    }

    setHudHidden(hidden) {
      this.hudHidden = hidden;
      // see pointermove: not armed if the pointer is already in the bottom strip (e.g. it just clicked Hide)
      const m = this.engine && this.engine.mouse;
      this.pillArmed = !(m && m.y >= window.innerHeight - 44);
      if (this.view) {
        this.view.hud.classList.toggle("hidden", hidden);
        if (this.view.unhideBtn) {
          this.view.unhideBtn.classList.remove("visible");
        }
      }
    }

    toggleHud() {
      this.setHudHidden(!this.hudHidden);
    }

    async loadShot() {
      let src = window.__swarmShot;
      window.__swarmShot = null;
      if (src) lastShot = { src, at: this.env.geom() };
      else if (lastShot) src = lastShot.src; // Replay reuses the click-time screenshot
      if (!src) return null;
      let img = null;
      let w = 0;
      if (src.startsWith("data:")) {
        try {
          const comma = src.indexOf(",");
          const meta = comma > 5 ? src.slice(5, comma) : "";
          const mime = meta.split(";")[0] || "image/png";
          const bin = atob(src.slice(comma + 1));
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          img = await createImageBitmap(new Blob([bytes], { type: mime }));
          w = img.width;
        } catch (_) {
          return null;
        }
      } else {
        const el = new Image();
        el.src = src;
        try {
          await el.decode();
        } catch (_) {
          return null;
        }
        img = el;
        w = el.naturalWidth;
      }
      if (!img || !w) return null;
      const g = lastShot && lastShot.src === src ? lastShot.at : this.env.geom();
      return { img, sx: g.sx, sy: g.sy, scale: w / innerWidth, valid: false };
    }

    async run() {
      if (WASM && WASM.ready) {
        await Promise.race([WASM.ready, sleep(60)]);
      }
      this.env = detectEnv();
      const shotP = this.loadShot();
      this.view = new View(this.env);
      this.engine = new Engine(this.view);
      this.engine.speed = this.speed;
      this.sfx = new Sound(this.view.glassConfig);
      this.sfx.init();
      if (audioResumePending) {
        audioResumePending = false;
        this.resumeAudioSession();
      }
      // 若持久化配置选中了已保存的自定义音效包，启动时自动应用其 BPM 与音源
      const initCfg = this.view.glassConfig || {};
      if (initCfg.soundPack === "custom" && Array.isArray(initCfg.savedSoundPacks) && initCfg.savedSoundPacks.length) {
        const hitSp = initCfg.activeSoundPackId
          ? initCfg.savedSoundPacks.find((p) => p.id === initCfg.activeSoundPackId)
          : initCfg.savedSoundPacks[0];
        if (hitSp) {
          if (this.sfx.engine && typeof this.sfx.engine.setCustomBpm === "function" && hitSp.bpm) {
            this.sfx.engine.setCustomBpm(hitSp.bpm);
          }
          if (hitSp.musicUrl || hitSp.typingUrl) {
            this.sfx.setCustomAudio({ customMusicUrl: hitSp.musicUrl || "", customTypingUrl: hitSp.typingUrl || "" });
          }
        }
      }
      this.engine.sfx = this.sfx;
      // 响应扩展图标右键「重构页面并录屏」指令
      const autoRec = window.__swarmAutoRecord || null;
      window.__swarmAutoRecord = null;
      if (autoRec) {
        this.recordShowHud = !!autoRec.showHud;
        this.recordAutoScroll = autoRec.autoScroll !== false;
        if (this.recordAutoScroll) this.tour = true;
      }
      this.engine.onStart = () => this.view.intro.classList.add("gone");
      this.engine.onComplete = () => this.onComplete();
      this.bind();
      this.last = performance.now();
      this.raf = requestAnimationFrame((t) => this.frame(t));
      await nextFrame();
      this.renderSoundBtn();
      this.renderRecBtn();
      this.renderMenuUI();
      const skipIntro = !!(this.view.glassConfig && this.view.glassConfig.skipIntro);
      this.sfx.intro();
      this.view.bg.classList.add("on");
      if (skipIntro) this.view.intro.classList.add("gone");
      else this.view.intro.classList.add("on");
      if (!window.__swarmBootMode) this.view.hud.classList.add("on");
      const mark = (k) => (this.timing[k] = Math.round(performance.now() - this.t0));
      await sleep(skipIntro ? 220 : 520);
      await unhidePage();
      mark("blank");
      if (this.dead) return;
      await this.scan();
      mark("scan");
      if (this.dead) return;
      try {
        await Promise.race([document.fonts.ready, sleep(1200)]);
      } catch (_) {}
      mark("fonts");
      this.view.measure();
      const shot = await shotP;
      if (shot) {
        const g = this.env.geom();
        shot.valid = Math.abs(g.sx - shot.sx) < 4 && Math.abs(g.sy - shot.sy) < 4;
      }
      let model;
      try {
        model = captureModel(this.env, shot);
      } catch (err) {
        console.error("[swarm-rebuild] capture failed", err);
        model = { items: [], tasks: [], groups: [], guides: [], docW: 0, docH: 0 };
      }
      mark("capture");
      if (this.dead) return;
      this.view.mount(model);
      this.engine.setModel(model);
      this.model = model;
      mark("mount");
      const targetWait = skipIntro ? 0 : window.__swarmBootMode ? 850 : 1500;
      const wait = targetWait - (performance.now() - this.t0);
      if (wait > 0) await sleep(wait);
      if (this.dead) return;
      if (autoRec && !this.recording) {
        const tb = this.view.hud.querySelector('[data-a="tour"]');
        if (tb && this.tour) {
          tb.classList.add("on");
          tb.textContent = "滚动中";
        }
        this.startRecording({ autoStopOnComplete: true }).catch(() => {});
      }
      this.engine.start();
    }

    async scan() {
      if (window.__swarmBootMode || (this.view && this.view.glassConfig && this.view.glassConfig.skipIntro)) return;
      const env = this.env;
      const g = env.geom();
      const H = env.scrollHeight();
      if (H <= g.vh * 1.25) return;
      const htmlEl = document.documentElement;
      const prevSB = htmlEl.style.scrollBehavior;
      htmlEl.style.scrollBehavior = "auto";
      this.view.frozen = { ...this.view.vp };
      const steps = Math.min(3, Math.ceil(H / (g.vh * 1.5)));
      for (let i = 1; i <= steps && !this.dead; i++) {
        env.scrollTo(Math.min(H, (H / steps) * i));
        await sleep(16);
      }
      env.scrollTo(g.sy, g.sx);
      await nextFrame();
      await sleep(80);
      for (let retry = 0; retry < 2; retry++) {
        const cur = env.geom();
        if (Math.abs(cur.sy - g.sy) < 2 && Math.abs(cur.sx - g.sx) < 2) break;
        env.scrollTo(g.sy, g.sx);
        await nextFrame();
      }
      htmlEl.style.scrollBehavior = prevSB;
      this.view.frozen = null;
      this.view._vpCache = null;
    }

    bind() {
      const on = (t, ev, fn, o) => {
        t.addEventListener(ev, fn, o);
        (this.unbinds || (this.unbinds = [])).push(() => t.removeEventListener(ev, fn, o));
      };
      const scrollTarget = this.env.isRoot ? window : this.env.scroller;
      on(scrollTarget, "scroll", () => {
        this.view._vpCache = null;
        if (!this.view.frozen) this.view.syncWorld();
      }, { passive: true });
      on(window, "resize", () => this.view.measure());
      on(window, "wheel", () => {
        if (this.engine.ready) this.engine.start();
      }, { passive: true });
      on(window, "pointermove", (e) => {
        this.engine.mouse = { x: e.clientX, y: e.clientY };
        if (this.hudHidden && this.view.unhideBtn) {
          const nearBottom = e.clientY >= window.innerHeight - 44;
          if (!nearBottom) this.pillArmed = true;
          this.view.unhideBtn.classList.toggle("visible", nearBottom && this.pillArmed);
        }
      }, { passive: true });
      // 触屏与移动端：单指移动跟随、拖出选框与轻触爆发
      let touchDrag = null;
      on(this.view.host, "touchstart", (e) => {
        this.unlockSound();
        if (!e.touches || !e.touches.length) return;
        const t = e.touches[0];
        this.engine.mouse = { x: t.clientX, y: t.clientY };
        if (!this.freePlay) return;
        touchDrag = { x0: t.clientX, y0: t.clientY, moved: false, lastTick: 0 };
        this.view.pulse(t.clientX, t.clientY);
        this.engine._burstPt = this.engine.fromViewport(t.clientX, t.clientY);
        this.engine.burstTimer = 0.22;
        if (this.sfx) this.sfx.press(t.clientX, innerWidth);
      }, { passive: true });
      on(this.view.host, "touchmove", (e) => {
        if (!e.touches || !e.touches.length) return;
        const t = e.touches[0];
        this.engine.mouse = { x: t.clientX, y: t.clientY };
        if (!this.freePlay || !touchDrag) return;
        const dx = Math.abs(t.clientX - touchDrag.x0);
        const dy = Math.abs(t.clientY - touchDrag.y0);
        if (dx > 8 || dy > 8) touchDrag.moved = true;
        if (touchDrag.moved) {
          this.engine.userDragBox = {
            x: Math.min(touchDrag.x0, t.clientX),
            y: Math.min(touchDrag.y0, t.clientY),
            w: dx,
            h: dy,
            accent: this.engine.vortexMode,
          };
          const now = performance.now();
          if (this.sfx && now - touchDrag.lastTick > 90) {
            touchDrag.lastTick = now;
            this.sfx.grow(0, t.clientX, innerWidth);
          }
          if (e.cancelable) e.preventDefault();
        }
      }, { passive: false });
      on(this.view.host, "touchend", () => {
        if (touchDrag && touchDrag.moved && this.engine.userDragBox && this.engine.userDragBox.w > 18) {
          if (this.sfx) this.sfx.snap(this.engine.userDragBox.x, innerWidth);
        }
        touchDrag = null;
        this.engine.userDragBox = null;
      }, { passive: true });

      // 桌面端自由交互模式：左键点击爆发/拖拽框选，右键或双击切换漩涡
      let ptrDrag = null;
      on(this.view.host, "pointerdown", (e) => {
        if (e.pointerType === "touch") return;
        if (!this.freePlay) {
          if (e.button === 0 && this.engine && this.engine.started) {
            this.view.pulse(e.clientX, e.clientY);
          }
          return;
        }
        if (e.button === 0) {
          ptrDrag = { x0: e.clientX, y0: e.clientY, moved: false, lastTick: 0 };
          this.view.pulse(e.clientX, e.clientY);
          this.engine._burstPt = this.engine.fromViewport(e.clientX, e.clientY);
          this.engine.burstTimer = 0.22;
          if (this.sfx) this.sfx.press(e.clientX, innerWidth);
        }
      });
      on(this.view.host, "pointermove", (e) => {
        if (!this.freePlay || !ptrDrag || e.pointerType === "touch") return;
        const dx = Math.abs(e.clientX - ptrDrag.x0);
        const dy = Math.abs(e.clientY - ptrDrag.y0);
        if (dx > 6 || dy > 6) ptrDrag.moved = true;
        if (ptrDrag.moved) {
          this.engine.userDragBox = {
            x: Math.min(ptrDrag.x0, e.clientX),
            y: Math.min(ptrDrag.y0, e.clientY),
            w: dx,
            h: dy,
            accent: this.engine.vortexMode,
          };
          const now = performance.now();
          if (this.sfx && now - ptrDrag.lastTick > 90) {
            ptrDrag.lastTick = now;
            this.sfx.grow(0, e.clientX, innerWidth);
          }
        }
      });
      const finishPtrDrag = () => {
        if (ptrDrag && ptrDrag.moved && this.engine.userDragBox && this.engine.userDragBox.w > 16) {
          if (this.sfx) this.sfx.snap(this.engine.userDragBox.x, innerWidth);
        }
        ptrDrag = null;
        this.engine.userDragBox = null;
      };
      on(window, "pointerup", finishPtrDrag);
      on(window, "pointercancel", finishPtrDrag);
      const toggleVortex = (cx, cy) => {
        this.engine.vortexMode = !this.engine.vortexMode;
        this.view.pulse(cx, cy);
        if (this.sfx) this.sfx.snap(cx, innerWidth);
        this._setStatus(
          this.engine.vortexMode
            ? [{ b: "漩涡模式" }, " 游标高速旋聚（再次右键/双击退出）"]
            : [{ b: "自由模式" }, " 点击爆发 · 拖拽框选 · 右键/双击切换漩涡"]
        );
      };
      on(this.view.host, "contextmenu", (e) => {
        if (!this.freePlay) return;
        e.preventDefault();
        toggleVortex(e.clientX, e.clientY);
      });
      on(this.view.host, "dblclick", (e) => {
        if (!this.freePlay) return;
        toggleVortex(e.clientX, e.clientY);
      });
      const clearMouse = () => {
        this.engine.mouse = null;
        if (this.view.unhideBtn) this.view.unhideBtn.classList.remove("visible");
      };
      on(document.documentElement, "pointerleave", clearMouse);
      on(document.documentElement, "mouseleave", clearMouse);
      on(window, "blur", clearMouse);
      on(window, "keydown", (e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          stop(false);
        } else if ((e.key === "m" || e.key === "M") && !e.metaKey && !e.ctrlKey && !e.altKey) {
          // ours while the swarm covers the page: don't also type into a field the page had focused
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) {
            this.sfx.setMusic(!this.sfx.musicOn);
            this._persistAudio();
            this.renderSoundBtn();
          }
        } else if ((e.key === "k" || e.key === "K") && !e.metaKey && !e.ctrlKey && !e.altKey) {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) {
            this.sfx.setTyping(!this.sfx.typingOn);
            this._persistAudio();
            this.renderSoundBtn();
          }
        } else if ((e.key === "h" || e.key === "H") && !e.metaKey && !e.ctrlKey && !e.altKey) {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) this.toggleHud(); // holding H mustn't flicker it
        } else if ((e.key === "r" || e.key === "R") && !e.metaKey && !e.ctrlKey && !e.altKey) {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) this.toggleRecording();
        }
        this.unlockSound();
      }, true);
      // browsers only let audio start after a click/keypress on the page
      on(window, "pointerdown", (e) => {
        this.unlockSound();
        if (!this.freePlay && e.pointerType !== "touch" && e.button === 0 && this.engine && this.engine.started) this.view.pulse(e.clientX, e.clientY);
      }, true);
      on(window, "mousedown", () => this.unlockSound(), true);
      on(window, "touchstart", () => this.unlockSound(), true);
      if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
        const onCfgChange = (changes, area) => {
          if (area !== "local" || !changes.glassConfig || this.dead) return;
          const next = changes.glassConfig.newValue || {};
          window.__swarmGlassConfig = Object.assign({}, window.__swarmGlassConfig || {}, next);
          if (typeof next.recordShowHud === "boolean") {
            this.recordShowHud = next.recordShowHud;
            this.renderRecBtn();
          }
          if (this.view) this.view.applyGlassConfig(window.__swarmGlassConfig);
          if (this.engine) this.engine.density = getDensity(this.view.glassConfig);
          if (this.sfx) {
            if (typeof next.musicOn === "boolean" && next.musicOn !== this.sfx.musicOn) this.sfx.setMusic(next.musicOn);
            if (typeof next.typingOn === "boolean" && next.typingOn !== this.sfx.typingOn) this.sfx.setTyping(next.typingOn);
            if (typeof next.soundPack === "string" && next.soundPack !== this.sfx.soundPack) this.sfx.setSoundPack(next.soundPack);
            if (typeof next.musicVol === "number" || typeof next.typingVol === "number") {
              this.sfx.setVolumes(
                typeof next.musicVol === "number" ? next.musicVol : this.sfx.musicVol,
                typeof next.typingVol === "number" ? next.typingVol : this.sfx.typingVol
              );
            }
            if (typeof next.customMusicUrl === "string" || typeof next.customTypingUrl === "string") {
              this.sfx.setCustomAudio({ customMusicUrl: next.customMusicUrl, customTypingUrl: next.customTypingUrl });
            }
            this.renderSoundBtn();
          }
          this.renderMenuUI();
        };
        chrome.storage.onChanged.addListener(onCfgChange);
        (this.unbinds || (this.unbinds = [])).push(() => chrome.storage.onChanged.removeListener(onCfgChange));
      }
      if (!this.env.isRoot) {
        on(this.view.host, "wheel", (e) => {
          e.preventDefault();
          this.env.scroller.scrollBy({ top: e.deltaY, left: e.deltaX, behavior: "instant" });
        }, { passive: false });
      }
      if (this.view.unhideBtn) {
        on(this.view.unhideBtn, "click", () => this.setHudHidden(false));
      }
      on(this.view.hudStage, "change", (e) => {
        const inp = e.target;
        if (!inp || !inp.dataset || inp.dataset.a !== "pack-file") return;
        const file = inp.files && inp.files[0];
        inp.value = "";
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === "string") this.applyCustomPackText(reader.result, file.name);
        };
        reader.readAsText(file);
      });
      on(this.view.hudStage, "input", (e) => {
        const inp = e.target;
        if (!inp || !inp.dataset) return;
        const a = inp.dataset.a;
        const mn = Number(inp.min) || 0;
        const mx = Number(inp.max) || 100;
        if (inp.type === "range" && mx > mn) {
          inp.style.setProperty("--pct", `${clamp(((Number(inp.value) - mn) / (mx - mn)) * 100, 0, 100).toFixed(1)}%`);
        }
        if (a === "mvol" || a === "tvol") {
          const val = clamp(Number(inp.value) / 100, 0, 1);
          if (this.sfx) {
            this.sfx.setVolumes(a === "mvol" ? val : this.sfx.musicVol, a === "tvol" ? val : this.sfx.typingVol);
          }
          const lbl = this.view.hudStage.querySelector(a === "mvol" ? '[data-a="mvol-val"]' : '[data-a="tvol-val"]');
          if (lbl) lbl.textContent = `${Math.round(val * 100)}%`;
          this._persistAudio();
        } else if (a === "cscale") {
          const val = clamp(Math.round(Number(inp.value) || 120) / 100, 0.7, 2.0);
          const base = window.__swarmGlassConfig || {};
          const next = Object.assign({}, base, { cursorScale: val });
          window.__swarmGlassConfig = next;
          if (this.view) this.view.applyGlassConfig(next);
          const lbl = this.view.hudStage.querySelector('[data-a="cscale-val"]');
          if (lbl) lbl.textContent = `${val.toFixed(2).replace(/\.?0+$/, "")}×`;
          this._persistAudio();
        } else if (a === "cmin" || a === "cmax") {
          const base = window.__swarmGlassConfig || {};
          const curDen = (this.engine && this.engine.density) || getDensity(base);
          let nextMin = curDen.min;
          let nextMax = curDen.max;
          const v = Math.round(Number(inp.value) || 1);
          if (a === "cmin") {
            nextMin = clamp(v, 1, 120);
            if (nextMin > nextMax) nextMax = nextMin;
          } else {
            nextMax = clamp(v, 1, 120);
            if (nextMax < nextMin) nextMin = nextMax;
          }
          const next = Object.assign({}, base, { cursorMin: nextMin, cursorMax: nextMax });
          window.__swarmGlassConfig = next;
          if (this.view) this.view.applyGlassConfig(next);
          if (this.engine) this.engine.density = getDensity(this.view ? this.view.glassConfig : next);
          this._persistAudio();
          this.renderMenuUI();
        } else if (a === "speed") {
          const val = clamp(Number(inp.value) || 0.5, 0.1, 5);
          this.speed = val;
          speedMemory = val;
          if (this.engine) this.engine.speed = val;
          const lbl = this.view.hudStage.querySelector('[data-a="speed-val"]');
          if (lbl) lbl.textContent = String(Math.round(val * 100) / 100) + "×";
        }
      });
      on(this.view.hudStage, "click", (e) => {
        const b = e.target.closest("button");
        if (!b || b.classList.contains("hud-unhide")) return;
        const a = b.dataset.a;
        if (a === "close") stop(false);
        else if (a === "live") stop(true);
        else if (a === "replay") restart();
        else if (a === "more") this.toggleMenu();
        else if (a === "tab") this.setMenuTab(b.dataset.v);
        else if (a === "hide") {
          this.toggleMenu(false);
          this.setHudHidden(true);
        } else if (a === "rec") this.toggleRecording();
        else if (a === "rec-hud") {
          this.recordShowHud = !this.recordShowHud;
          this._persistAudio();
          this.renderRecBtn();
        } else if (a === "rec-scroll") {
          this.recordAutoScroll = !this.recordAutoScroll;
          this._persistAudio();
          this.renderMenuUI();
        } else if (a === "import-pack") {
          const pf = this.view.hudStage.querySelector('[data-a="pack-file"]');
          if (pf) pf.click();
        } else if (a === "sample-pack") {
          this.downloadSamplePack();
        } else if (a === "saved-skin") {
          this.selectSavedSkin(b.dataset.id);
        } else if (a === "del-skin") {
          this.deleteSavedSkin(b.dataset.id);
        } else if (a === "saved-sound") {
          this.selectSavedSoundPack(b.dataset.id);
        } else if (a === "del-sound") {
          this.deleteSavedSoundPack(b.dataset.id);
        } else if (a === "clear-pack") {
          const base = (this.view && this.view.glassConfig) || window.__swarmGlassConfig || {};
          const next = Object.assign({}, base, {
            customPackJson: "",
            savedSkins: [],
            activeSkinId: "",
            savedSoundPacks: [],
            activeSoundPackId: "",
            cursorStyle: base.cursorStyle === "custom" ? "crystal" : base.cursorStyle,
            soundPack: base.soundPack === "custom" ? "groove" : base.soundPack,
          });
          window.__swarmGlassConfig = next;
          if (this.view) this.view.applyGlassConfig(next);
          if (this.sfx && base.soundPack === "custom") {
            this.sfx.setSoundPack("groove");
            this.sfx.setCustomAudio({ customMusicUrl: "", customTypingUrl: "" });
          }
          this._persistAudio();
          this.renderMenuUI();
          const note = this.view.hudStage.querySelector('[data-a="pack-status"]');
          if (note) note.textContent = "已清空本地保存的皮肤与音效包并恢复默认。";
        } else if (a === "tour") {
          this.tour = !this.tour;
          b.classList.toggle("on", this.tour);
          b.textContent = this.tour ? "滚动中" : "滚动";
          if (this.tour) this.engine.start();
        } else if (a === "music") {
          if (this.sfx.musicOn && this.sfx.blocked) this.sfx.resume();
          else this.sfx.setMusic(!this.sfx.musicOn);
          this._persistAudio();
          setTimeout(() => this.renderSoundBtn(), 60);
        } else if (a === "typing") {
          if (this.sfx.typingOn && this.sfx.blocked) this.sfx.resume();
          else this.sfx.setTyping(!this.sfx.typingOn);
          this._persistAudio();
          setTimeout(() => this.renderSoundBtn(), 60);
        } else if (a === "pack") {
          const p = b.dataset.v || "groove";
          const next = Object.assign({}, (this.view && this.view.glassConfig) || window.__swarmGlassConfig || {}, {
            soundPack: p,
            activeSoundPackId: "",
            customMusicUrl: "",
            customTypingUrl: "",
          });
          window.__swarmGlassConfig = next;
          if (this.view) this.view.applyGlassConfig(next);
          if (this.sfx) {
            this.sfx.setSoundPack(p);
            if (this.sfx.blocked) this.sfx.resume();
          }
          this._persistAudio();
          this.renderMenuUI();
        } else if (a === "cstyle") {
          const cs = b.dataset.v || "crystal";
          const next = Object.assign({}, (this.view && this.view.glassConfig) || window.__swarmGlassConfig || {}, {
            cursorStyle: cs,
            activeSkinId: "",
          });
          window.__swarmGlassConfig = next;
          if (this.view) this.view.applyGlassConfig(next);
          this._persistAudio();
          this.renderMenuUI();
        } else if (a === "ripples") {
          const base = window.__swarmGlassConfig || {};
          const next = Object.assign({}, base, { ripples: base.ripples === false });
          window.__swarmGlassConfig = next;
          if (this.view) this.view.applyGlassConfig(next);
          this._persistAudio();
          this.renderMenuUI();
        } else if (a === "pen-cursor") {
          const base = window.__swarmGlassConfig || {};
          const next = Object.assign({}, base, { showPenCursor: base.showPenCursor === false });
          window.__swarmGlassConfig = next;
          if (this.view) this.view.applyGlassConfig(next);
          this._persistAudio();
          this.renderMenuUI();
        } else if (a === "cross-cursor") {
          const base = window.__swarmGlassConfig || {};
          const next = Object.assign({}, base, { showCrossCursor: base.showCrossCursor === false });
          window.__swarmGlassConfig = next;
          if (this.view) this.view.applyGlassConfig(next);
          this._persistAudio();
          this.renderMenuUI();
        } else if (a === "skip-intro") {
          const base = window.__swarmGlassConfig || {};
          const next = Object.assign({}, base, { skipIntro: !base.skipIntro });
          window.__swarmGlassConfig = next;
          if (this.view) this.view.applyGlassConfig(next);
          this._persistAudio();
          this.renderMenuUI();
        }
      });
    }

    _persistAudio() {
      const base = (this.view && this.view.glassConfig) || window.__swarmGlassConfig || {};
      const cfg = Object.assign({}, base, {
        ripples: base.ripples !== false,
        skipIntro: !!base.skipIntro,
        musicOn: this.sfx ? this.sfx.musicOn : true,
        typingOn: this.sfx ? this.sfx.typingOn : true,
        soundPack: this.sfx ? this.sfx.soundPack : (base.soundPack || "groove"),
        musicVol: this.sfx ? this.sfx.musicVol : (typeof base.musicVol === "number" ? base.musicVol : 0.85),
        typingVol: this.sfx ? this.sfx.typingVol : (typeof base.typingVol === "number" ? base.typingVol : 0.95),
        recordShowHud: !!this.recordShowHud,
        recordAutoScroll: !!this.recordAutoScroll,
        cursorScale: typeof base.cursorScale === "number" ? base.cursorScale : 1.2,
        customPackJson: base.customPackJson || "",
        savedSkins: Array.isArray(base.savedSkins) ? base.savedSkins : [],
        activeSkinId: base.activeSkinId || "",
        savedSoundPacks: Array.isArray(base.savedSoundPacks) ? base.savedSoundPacks : [],
        activeSoundPackId: base.activeSoundPackId || "",
      });
      window.__swarmGlassConfig = cfg;
      if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
        chrome.storage.local.set({ glassConfig: cfg }).catch(() => {});
      }
      try {
        localStorage.setItem("swarm_glass_config", JSON.stringify(cfg));
      } catch (_) {}
    }

    renderRecBtn() {
      const hr = this.view && (this.view.hudRoot || this.view.root);
      if (!hr) return;
      const rb = hr.querySelector('[data-a="rec"]');
      const ro = hr.querySelector('[data-a="rec-hud"]');
      if (rb) {
        rb.classList.toggle("recording", this.recording);
        if (this.recording && this.recState) {
          const sec = Math.floor((Date.now() - this.recState.startedAt) / 1000);
          const mm = String(Math.floor(sec / 60)).padStart(2, "0");
          const ss = String(sec % 60).padStart(2, "0");
          setMarkup(rb, `<i class="rdot"></i><span>停止 ${mm}:${ss}</span>`);
          rb.title = "点击或按 R 停止录制并导出视频";
        } else {
          setMarkup(rb, `<i class="rdot"></i><span>录制</span>`);
          rb.title = "开始录制高清视频 (R)";
        }
      }
      if (ro) {
        ro.classList.toggle("on", !!this.recordShowHud);
        ro.textContent = this.recordShowHud ? "成片含栏" : "成片无栏";
        ro.title = this.recordShowHud
          ? "当前：录制的视频中也会保留底部控制栏（点击切换为纯净无按钮画面）"
          : "当前：你屏幕仍可见控制栏，但导出的视频里自动隐藏按钮（点击切换）";
        ro.hidden = this.recording;
      }
    }

    toggleRecording() {
      if (this.recording) this.stopRecording();
      else this.startRecording({ autoStopOnComplete: !!this.recordAutoScroll && !this.complete });
    }

    async startRecording({ autoStopOnComplete = false } = {}) {
      if (this.recording || this.dead) return;
      if (this.recordAutoScroll && !this.complete && !this.tour) {
        this.tour = true;
        const tb = this.view && this.view.hud && this.view.hud.querySelector('[data-a="tour"]');
        if (tb) {
          tb.classList.add("on");
          tb.textContent = "滚动中";
        }
        if (this.engine) this.engine.start();
      }
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== "function" || typeof MediaRecorder === "undefined") {
        this._setStatus(["当前浏览器不支持标签页录制"]);
        return;
      }
      let displayStream = null;
      try {
        displayStream = await navigator.mediaDevices.getDisplayMedia({
          preferCurrentTab: true,
          selfBrowserSurface: "include",
          surfaceSwitching: "exclude",
          video: { frameRate: 60 },
          audio: false,
        });
      } catch (_) {
        return;
      }
      if (this.dead) {
        displayStream.getTracks().forEach((t) => t.stop());
        return;
      }
      const vTrack = displayStream.getVideoTracks()[0];
      if (!vTrack) {
        displayStream.getTracks().forEach((t) => t.stop());
        return;
      }

      let isolated = false;
      let pipWin = null;
      let hidHostForRec = false;
      if (!this.recordShowHud) {
        try {
          if (typeof RestrictionTarget !== "undefined" && typeof vTrack.restrictTo === "function" && this.view && this.view.host) {
            const target = await RestrictionTarget.fromElement(this.view.host);
            await vTrack.restrictTo(target);
            isolated = true;
          }
        } catch (_) {
          isolated = false;
        }
        if (!isolated && this.view && this.view.hudHost) {
          this.view.hudHost.style.setProperty("display", "none", "important");
          hidHostForRec = true;
          try {
            if (window.documentPictureInPicture && typeof window.documentPictureInPicture.requestWindow === "function") {
              pipWin = await window.documentPictureInPicture.requestWindow({ width: 230, height: 68 });
              pipWin.document.body.style.cssText = "margin:0;height:100vh;display:grid;place-items:center;background:#0f172a;font-family:-apple-system,'Microsoft YaHei UI',sans-serif;";
              const btn = pipWin.document.createElement("button");
              btn.textContent = "● 正在纯净录屏（点击停止）";
              btn.style.cssText = "padding:10px 16px;border:0;border-radius:999px;background:#ef4444;color:#fff;font:600 12px/1 sans-serif;cursor:pointer;";
              btn.onclick = () => this.stopRecording();
              pipWin.document.body.appendChild(btn);
              pipWin.addEventListener("pagehide", () => this.stopRecording());
            }
          } catch (_) {
            pipWin = null;
          }
        }
      }

      const audioStream = this.sfx && typeof this.sfx.enterRecordAudio === "function" ? this.sfx.enterRecordAudio() : null;
      const tracks = [vTrack, ...(audioStream ? audioStream.getAudioTracks() : [])];
      const combined = new MediaStream(tracks);
      const mimeTypes = [
        "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
        "video/mp4",
        "video/webm;codecs=vp9,opus",
        "video/webm;codecs=vp8,opus",
        "video/webm",
      ];
      const mimeType = mimeTypes.find((m) => MediaRecorder.isTypeSupported(m)) || "";
      const chunks = [];
      let recorder;
      try {
        recorder = new MediaRecorder(combined, mimeType ? { mimeType, videoBitsPerSecond: 6_000_000 } : { videoBitsPerSecond: 6_000_000 });
      } catch (_) {
        recorder = new MediaRecorder(combined);
      }

      const recState = {
        recorder,
        displayStream,
        chunks,
        startedAt: Date.now(),
        mimeType: recorder.mimeType || mimeType || "video/webm",
        hidHostForRec,
        pipWin,
        autoStopOnComplete: !!autoStopOnComplete,
        timer: null,
      };
      this.recording = true;
      this.recState = recState;
      this.renderRecBtn();
      recState.timer = setInterval(() => this.renderRecBtn(), 500);

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
      recorder.onstop = () => {
        clearInterval(recState.timer);
        if (recState.hidHostForRec && this.view && this.view.hudHost && !this.dead) {
          this.view.hudHost.style.setProperty("display", "block", "important");
        }
        if (recState.pipWin) {
          try { recState.pipWin.close(); } catch (_) {}
        }
        try { displayStream.getTracks().forEach((t) => t.stop()); } catch (_) {}
        if (this.sfx && typeof this.sfx.exitRecordAudio === "function") {
          this.sfx.exitRecordAudio(!this.dead, !this.complete);
        }
        this.recording = false;
        this.recState = null;
        this.renderRecBtn();
        if (chunks.length) {
          const ext = recState.mimeType.includes("mp4") ? "mp4" : "webm";
          const d = new Date();
          const pad = (n) => String(n).padStart(2, "0");
          const fname = `liquid-glass-cursors-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.${ext}`;
          const blob = new Blob(chunks, { type: recState.mimeType });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = fname;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 10000);
        }
      };
      vTrack.onended = () => this.stopRecording();
      recorder.start(250);
    }

    stopRecording() {
      const st = this.recState;
      if (!st) return;
      if (st.recorder && st.recorder.state !== "inactive") {
        try { st.recorder.stop(); } catch (_) {}
      } else {
        clearInterval(st.timer);
        try { st.displayStream.getTracks().forEach((t) => t.stop()); } catch (_) {}
        this.recording = false;
        this.recState = null;
        this.renderRecBtn();
      }
    }

    unlockSound() {
      if (this.dead || !this.sfx || !this.sfx.blocked) return;
      this.sfx.resume();
      setTimeout(() => this.renderSoundBtn(), 80);
    }

    renderSoundBtn() {
      if (!this.sfx || !this.view) return;
      const hr = this.view.hudRoot || this.view.root;
      const blocked = this.sfx.blocked;
      const mb = hr.querySelector('[data-a="music"]');
      const tb = hr.querySelector('[data-a="typing"]');
      if (mb) {
        const tap = this.sfx.musicOn && blocked;
        const key = this.sfx.musicOn ? (tap ? "tap" : "on") : "off";
        if (mb._k !== key) {
          mb._k = key;
          mb.classList.toggle("off", key === "off");
          mb.classList.toggle("tap", tap);
          setMarkup(mb, `${MUSIC_ICON}<span>音乐</span>`);
          mb.title = this.sfx.musicOn ? (tap ? "点击任意位置启用音乐 (M)" : "音乐已开启，点击静音 (M)") : "音乐已关闭，点击开启 (M)";
        }
      }
      if (tb) {
        const tap = this.sfx.typingOn && blocked && !this.sfx.musicOn;
        const key = this.sfx.typingOn ? (tap ? "tap" : "on") : "off";
        if (tb._k !== key) {
          tb._k = key;
          tb.classList.toggle("off", key === "off");
          tb.classList.toggle("tap", tap);
          setMarkup(tb, `${KEY_ICON}<span>打字声</span>`);
          tb.title = this.sfx.typingOn ? (tap ? "点击任意位置启用音效 (K)" : "打字音效已开启，点击静音 (K)") : "打字音效已关闭，点击开启 (K)";
        }
      }
    }

    frame(now) {
      if (this.dead) return;
      if (this.view) this.view._vpCache = null;
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      try {
        if (!this.tour) this._tourOn = false;
        this.engine.tour = this.tour;
        this.engine.step(dt);
        if (this.tour) this.tourStep(dt);
        this.view.render(this.engine, dt);
        if (!this._hudT || now - this._hudT > 200) {
          this._hudT = now;
          this.updateHud();
          this.renderSoundBtn();
        }
      } catch (err) {
        console.error("[swarm-rebuild]", err);
      }
      this.raf = requestAnimationFrame((t) => this.frame(t));
    }

    tourStep(dt) {
      const E = this.engine;
      if (!E.started) return;
      if (!this._tourOn) {
        this._tourOn = true;
        this._tourWaitFrom = Math.max(1, E.backlog());
        this._tourArmed = false;
        this.tourV = 0;
        this.tourAcc = 0;
      }
      const g = this.env.geom();
      const maxY = this.env.scrollHeight() - g.vh;
      if (g.sy >= maxY - 1) {
        this.tourV = 0;
        return;
      }
      const den = (E && E.density) || DEFAULT_DENSITY;
      const crew = Math.max(den.min, E.cursors.filter((c) => !c.leaving).length);
      const backlog = E.backlog();
      // 点击滚动后先只亮「滚动中」：等当前屏差不多重构完（剩余 ≤ 初始 backlog 的 10%）才起滚；
      // 起滚后不再停车，一直滚到整页完成（拥挤时也保持最低巡航速度）
      if (!this._tourArmed && backlog <= Math.max(4, Math.ceil(this._tourWaitFrom * 0.1))) this._tourArmed = true;
      const target = !this._tourArmed ? 0 : backlog <= Math.max(4, crew * 0.6) ? 230 : backlog <= crew * 1.5 ? 80 : 60;
      this.tourV += (target - this.tourV) * Math.min(1, dt * 2.5);
      this.tourAcc += this.tourV * dt;
      if (this.tourAcc >= 1) {
        const d = Math.floor(this.tourAcc);
        this.tourAcc -= d;
        this.env.scrollBy(d);
      }
    }

    _setStatus(parts) {
      const s = this.view.status;
      s.textContent = "";
      for (const p of parts) {
        if (typeof p === "string") s.appendChild(document.createTextNode(p));
        else if (p.sep) {
          const sp = document.createElement("span");
          sp.className = "sep";
          s.appendChild(sp);
        } else if (p.b != null) {
          const b = document.createElement("b");
          b.textContent = String(p.b);
          s.appendChild(b);
        }
      }
    }

    updateHud() {
      const E = this.engine;
      const v = this.view;
      if (!E.ready) return;
      const liveCount = E.cursors.filter((c) => !c.leaving).length;
      const total = E.tasks.length;
      const done = E.doneCount;
      if (this.complete) return;
      if (!E.started) {
        this._setStatus([{ b: E.cursors.length }, " 游标就绪", { sep: true }, `${total.toLocaleString()} 图层`]);
      } else {
        const pend = E.tasks.length - done;
        const below = E.tasks.some((t) => t.state === "wait" && t.layer === "world" && t.gate > E.frontier);
        const parts = [{ b: liveCount }, " 游标", { sep: true }, { b: done.toLocaleString() }, ` / ${total.toLocaleString()} 图层`];
        if (below && pend && !this.tour && E.backlog() === 0) parts.push({ sep: true }, "滚动继续");
        this._setStatus(parts);
      }
      v.barFill.style.width = total ? `${(done / total) * 100}%` : "0%";
      const busy = E.cursors.filter((c) => c.task).slice(-4);
      const count = busy.length;
      const showCount = count > 0 ? count : 1;
      if (showCount !== this._dotsCount) {
        this._dotsCount = showCount;
        const list = count > 0 ? busy : E.cursors.slice(0, 1);
        v.dots.textContent = "";
        for (const c of list) {
          const dot = document.createElement("i");
          dot.title = c.name;
          if (count === 0) dot.style.opacity = ".55";
          v.dots.appendChild(dot);
        }
      }
    }

    onComplete() {
      this.complete = true;
      // a hidden toolbar stays hidden so the end of a recording stays clean (H or the bottom edge brings it back)
      if (this.sfx) this.sfx.finale();
      const E = this.engine;
      const v = this.view;
      const peak = Math.max(E.peakActive || 0, E.cursors.filter((c) => !c.leaving).length);
      const secs = (E.endTime - E.startTime).toFixed(1);
      this._setStatus([{ b: peak }, " 游标 · ", { b: `${secs}秒` }, " 重塑完成"]);
      v.barFill.style.width = "100%";
      v.dots.textContent = "";
      const hr = v.hudRoot || v.root;
      hr.querySelector('[data-a="live"]').hidden = false;
      hr.querySelector('[data-a="replay"]').hidden = false;
      const tb = hr.querySelector('[data-a="tour"]');
      if (tb) tb.hidden = true;
      this.tour = false;
      this.renderMenuUI();
      if (this.recording && this.recState && this.recState.autoStopOnComplete) {
        setTimeout(() => {
          if (!this.dead && this.recording) this.stopRecording();
        }, 900);
      }
      if (window.__swarmBootMode) {
        const stay = (window.__swarmBootConfig && typeof window.__swarmBootConfig.autoExitMs === "number")
          ? window.__swarmBootConfig.autoExitMs : 450;
        setTimeout(() => {
          if (!this.dead && !this.freePlay) stop(true);
        }, stay);
      }
    }

    destroy(reveal) {
      if (this.recording) this.stopRecording();
      for (const st of liveCanvasStreams) {
        try { st.getTracks().forEach((t) => t.stop()); } catch (_) {}
      }
      liveCanvasStreams = [];
      unhidePage();
      if (this.sfx) {
        if (reveal) this.sfx.release();
        this.sfx.close(reveal ? 1.4 : 0.25);
      }
      if (!this.view) {
        // startup failed before the overlay existed
        this.dead = true;
        cancelAnimationFrame(this.raf);
        return;
      }
      const finish = () => {
        this.dead = true;
        cancelAnimationFrame(this.raf);
        for (const u of this.unbinds || []) u();
        this.view.host.remove();
        if (this.view.hudHost) this.view.hudHost.remove();
      };
      if (reveal) {
        this.engine.releasing = true;
        this.engine.flocking = true;
        for (const c of this.engine.cursors) {
          c.gen = null;
          c.follow = false;
        }
        this.view.hud.classList.remove("on");
        setTimeout(() => {
          this.view.host.style.setProperty("opacity", "0", "important");
          if (this.view.hudHost) this.view.hudHost.style.setProperty("opacity", "0", "important");
        }, 450);
        setTimeout(finish, 1150);
      } else {
        this.view.host.style.setProperty("transition", "opacity .25s ease", "important");
        this.view.host.style.setProperty("opacity", "0", "important");
        if (this.view.hudHost) {
          this.view.hudHost.style.setProperty("transition", "opacity .25s ease", "important");
          this.view.hudHost.style.setProperty("opacity", "0", "important");
        }
        this.dead = true;
        cancelAnimationFrame(this.raf);
        for (const u of this.unbinds || []) u();
        setTimeout(() => {
          this.view.host.remove();
          if (this.view.hudHost) this.view.hudHost.remove();
        }, 260);
      }
    }
  }

  // background.js may have hidden everything but media for its screenshot;
  // put the page back once our canvas covers it (or if we bail out early).
  async function unhidePage() {
    if (!window.__swarmHidden) return;
    window.__swarmHidden = false;
    try {
      if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage) await chrome.runtime.sendMessage({ type: "swarm:unhide" });
    } catch (_) {}
    if (typeof window.__swarmUnhide === "function") {
      try {
        window.__swarmUnhide();
      } catch (_) {}
    }
    await nextFrame();
  }

  let app = null;
  let lastShot = null;
  let speedMemory = 0.5;
  let audioResumePending = false;
  let liveCanvasStreams = [];

  function start() {
    if (app) return;
    const a = (app = new App());
    a.run().catch((err) => {
      console.error("[swarm-rebuild]", err);
      // A failed start must not leave the page hidden, an invisible overlay over it, or a
      // half-started app that makes the next click "toggle off" instead of starting again.
      unhidePage();
      if (app === a) stop(false);
    });
  }

  function stop(reveal) {
    if (!app) return;
    const a = app;
    app = null;
    // Session over: the next click must take a fresh screenshot, never reuse this one
    // (or one a failed start never consumed). Replay goes through restart(), which keeps it.
    lastShot = null;
    window.__swarmShot = null;
    a.destroy(reveal);
  }

  function restart() {
    if (app) {
      const a = app;
      app = null;
      a.dead = true;
      cancelAnimationFrame(a.raf);
      for (const u of a.unbinds || []) u();
      if (a.recording) a.stopRecording();
      a.view.host.remove();
      if (a.view.hudHost) a.view.hudHost.remove();
      if (a.sfx) a.sfx.close(0.1);
      for (const st of liveCanvasStreams) {
        try { st.getTracks().forEach((t) => t.stop()); } catch (_) {}
      }
      liveCanvasStreams = [];
      // 无论有没有截图，都回到本轮起点：在页面底部点「重构」不能还留在底部起跑（无 lastShot 时也要回顶）
      const r0 = lastShot ? lastShot.at : { sy: 0, sx: 0 };
      a.env.scrollTo(r0.sy, r0.sx);
      audioResumePending = true;
    }
    start();
  }

  window[KEY] = {
    toggle() {
      if (app) stop(false);
      else start();
    },
    start,
    stop,
    applyGlassConfig(cfg) {
      window.__swarmGlassConfig = Object.assign({}, window.__swarmGlassConfig || {}, cfg);
      if (app && app.view) {
        app.view.applyGlassConfig(window.__swarmGlassConfig);
        if (app.engine) app.engine.density = getDensity(app.view.glassConfig);
      }
    },
    get app() {
      return app;
    },
    debug: { captureModel, detectEnv, Sound },
  };
  start();
})();
