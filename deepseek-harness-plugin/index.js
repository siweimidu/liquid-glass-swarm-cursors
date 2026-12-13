/**
 * Liquid Glass Cursors · DeepSeek Harness 主进程插件 (Host half)
 *
 * 参考 DSH 标准预览插件架构：
 * 1. 通过 ctx.webServer.register 在 /__dsh_liquid_glass__ 挂载内存级实时预览路由；
 * 2. 同时在 127.0.0.1 备用端口启动镜像 HTTP 服务（绕开 DSH 内置右侧边栏浏览器的同源与同端口限制）；
 * 3. 监听 ctx.on('fs/observed') 自动锁定 AI 刚创建或修改的 HTML 文件，并在内存中注入零按钮版 runtime.js；
 * 4. 绝不改写磁盘源文件（不干扰 AI 的文件版本校验），动画播完 450ms 后自动退场，网页修改时通过 /__version 自动重播。
 */
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PREFIX = '/__dsh_liquid_glass__';
const GUI_PORT = 50993;

export const inject = ['webServer'];

const MIME = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
  '.pdf': 'application/pdf', '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
};

const SKIP = new Set([
  'node_modules', '.git', '.cache', '.next', 'coverage', '.turbo',
  '.DS_Store', 'vendor', 'bower_components', 'deepseek-harness-plugin', 'dsh-liquid-glass-cursors',
]);

const WATCH_RE = /\.(html?|css|js|mjs|cjs|jsx|ts|tsx|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|eot|mp4|webm|mp3|wav|ogg)$/i;

function dirHasHtml(dir) {
  let found = false;
  let visited = 0;
  const walk = (d, depth) => {
    if (depth > 4 || visited > 800 || found) return;
    let ents;
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch (_) { return; }
    for (const e of ents) {
      if (visited++ > 800 || found) return;
      if (SKIP.has(e.name)) continue;
      const full = path.join(d, e.name);
      let isDir = false;
      let isFile = false;
      try { isDir = e.isDirectory(); isFile = e.isFile(); } catch (_) {}
      if (isDir) { walk(full, depth + 1); continue; }
      if (isFile && /\.(html|htm)$/i.test(e.name)) { found = true; return; }
    }
  };
  walk(dir, 0);
  return found;
}

function discoverRoot(ctx) {
  const candidates = [];
  if (process.env.LG_CURSORS_ROOT) candidates.push(process.env.LG_CURSORS_ROOT);
  if (process.env.SWARM_REBUILD_ROOT) candidates.push(process.env.SWARM_REBUILD_ROOT);
  try {
    const here = fs.realpathSync(fileURLToPath(import.meta.url));
    const grandparent = path.dirname(path.dirname(here));
    if (path.basename(grandparent) !== 'node_modules') candidates.push(grandparent);
    candidates.push(path.dirname(here));
  } catch (_) {}
  try {
    const wd = ctx && ctx.get && ctx.get('workingDirectory');
    if (wd && typeof wd.defaultDirectory === 'string') candidates.push(wd.defaultDirectory);
  } catch (_) {}
  try {
    const f = ctx && ctx.get && ctx.get('fs');
    if (f && f.config && typeof f.config.cwd === 'string') candidates.push(f.config.cwd);
  } catch (_) {}
  candidates.push(process.cwd());
  for (const k of ['PWD', 'INIT_CWD']) if (process.env[k]) candidates.push(process.env[k]);

  let firstDir = null;
  for (const c of candidates) {
    let real;
    try { real = fs.realpathSync(c); } catch (_) { continue; }
    let st;
    try { st = fs.statSync(real); } catch (_) { continue; }
    if (!st.isDirectory()) continue;
    if (!firstDir) firstDir = real;
    if (dirHasHtml(real)) return real;
  }
  return firstDir || (() => { try { return fs.realpathSync(process.cwd()); } catch (_) { return process.cwd(); } })();
}

export function apply(ctx) {
  let root = discoverRoot(ctx);
  let rootUsable = dirHasHtml(root);
  const runtime = loadRuntime(root);
  const pkg = loadPackageMeta(root);
  const market = marketIndex(pkg, loadIconData(root), loadLocaleText(root));

  let pinned = null;
  let previewPort = 0;
  let previewServer = null;

  const onObserved = (target, observation) => {
    try {
      if (!observation || observation.kind !== 'present') return;
      const dp = target && target.displayPath;
      if (typeof dp !== 'string' || !/\.html?$/i.test(dp)) return;
      const abs = path.isAbsolute(dp) ? path.normalize(dp) : path.resolve(root, dp);
      if (!rootUsable) {
        try {
          let cur = path.dirname(abs);
          for (let i = 0; i < 6 && cur && cur !== path.dirname(cur); i++) {
            if (dirHasHtml(cur)) {
              root = fs.realpathSync(cur);
              rootUsable = true;
              pinned = null;
              break;
            }
            cur = path.dirname(cur);
          }
        } catch (_) {}
      }
      let phys = abs;
      try { phys = fs.realpathSync(abs); } catch (_) { phys = abs; }
      if (phys !== root && !phys.startsWith(root + path.sep)) return;
      const rel = path.relative(root, phys).split(path.sep).join('/');
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return;
      pinned = { rel, ts: Date.now() };
    } catch (_) {}
  };

  function relToAbs(rel) {
    const cleaned = String(rel).replace(/\\/g, '/');
    const abs = path.resolve(root, cleaned);
    if (abs !== root && !abs.startsWith(root + path.sep)) return null;
    return abs;
  }

  function validTarget(rel) {
    if (!rel || typeof rel !== 'string') return null;
    const abs = relToAbs(rel);
    if (!abs) return null;
    try { if (!fs.statSync(abs).isFile()) return null; } catch (_) { return null; }
    return rel;
  }

  function scanAll() {
    const out = [];
    let visited = 0;
    const walk = (dir, depth) => {
      if (depth > 6 || visited > 4000) return;
      let ents;
      try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
      for (const e of ents) {
        if (visited++ > 4000) return;
        if (SKIP.has(e.name)) continue;
        const full = path.join(dir, e.name);
        let isDir = false;
        let isFile = false;
        try { isDir = e.isDirectory(); isFile = e.isFile(); } catch (_) {}
        if (isDir) { walk(full, depth + 1); continue; }
        if (isFile && WATCH_RE.test(e.name)) {
          try {
            const st = fs.statSync(full);
            out.push({
              rel: path.relative(root, full).split(path.sep).join('/'),
              mt: st.mtimeMs,
              ct: st.ctimeMs,
              size: st.size,
            });
          } catch (_) {}
        }
      }
    };
    walk(root, 0);
    return out;
  }

  function htmlFiles(all) {
    return all.filter((f) => /\.html?$/i.test(f.rel))
      .sort((a, b) => (b.mt - a.mt) || a.rel.localeCompare(b.rel));
  }

  function fingerprint(all) {
    const s = all.map((f) => `${f.rel}:${f.mt}:${f.ct}:${f.size}`).sort().join('|');
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return `${(h >>> 0).toString(36)}.${all.length}#${pinned ? pinned.rel : '-'}`;
  }

  function send(req, res, code, type, body, extra) {
    const headers = Object.assign({ 'Content-Type': type, 'Cache-Control': 'no-store' }, extra || {});
    try { res.writeHead(code, headers); } catch (_) {}
    try { res.end(req.method === 'HEAD' ? undefined : body); } catch (_) {}
  }

  function bootSnippet() {
    return '<style>html.__lg_boot body{opacity:0!important}</style>' +
      '<script>(function(){try{var d=document.documentElement;d.classList.add("__lg_boot");' +
      'window.__swarmUnhide=function(){try{d.classList.remove("__lg_boot")}catch(e){}};' +
      'window.setTimeout(function(){try{d.classList.remove("__lg_boot")}catch(e){}},2600);' +
      '}catch(e){}})();<\/script>';
  }

  function injectHtml(html, rel) {
    let out = String(html);
    out = out.replace(/<meta[^>]*http-equiv\s*=\s*(["']?)content-security-policy\1[^>]*>/gi, '');
    out = out.replace(/<base\b[^>]*>/gi, '');
    out = out.replace(/(\b(?:src|href|action|poster)\s*=\s*["'])\/(?!\/)/gi, '$1' + PREFIX + '/');
    const boot = bootSnippet();
    if (/<head[^>]*>/i.test(out)) out = out.replace(/<head[^>]*>/i, '$&' + boot);
    else if (/<html[^>]*>/i.test(out)) out = out.replace(/<html[^>]*>/i, '$&' + boot);
    else out = boot + out;
    const cfg =
      '<script>window.__LG_DSH_PREFIX__=' + JSON.stringify(PREFIX) + ';' +
      'window.__SWARM_SRC__=' + JSON.stringify(rel || '__waiting__') + ';' +
      'window.__swarmBootMode=true;' +
      'window.__swarmHidden=true;' +
      'window.__swarmBootConfig={autoExitMs:450,soundOn:false};<\/script>' +
      '<script src="' + PREFIX + '/__runtime.js"><\/script>';
    if (/<\/body\s*>/i.test(out)) out = out.replace(/<\/body\s*>/i, cfg + '</body>');
    else if (/<\/html\s*>/i.test(out)) out = out.replace(/<\/html\s*>/i, cfg + '</html>');
    else out = out + cfg;
    return out;
  }

  function waitingHtml() {
    return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
      '<title>Liquid Glass Cursors · 等待网页生成</title><style>html,body{height:100%;margin:0}' +
      'body{display:flex;align-items:center;justify-content:center;background:#0b1120;' +
      'color:#e2e8f0;font:15px/1.75 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei UI",sans-serif;' +
      'text-align:center}.b{max-width:520px;padding:30px 28px;border-radius:20px;background:rgba(255,255,255,.06);' +
      'border:1px solid rgba(255,255,255,.14);box-shadow:0 20px 50px rgba(0,0,0,.35)}h2{margin:0 0 8px;font-weight:600;color:#7dd3fc}' +
      '.s{opacity:.68;font-size:13px;margin-top:12px}</style></head><body><div class="b">' +
      '<h2>Liquid Glass Cursors · 液态玻璃游标</h2>' +
      '<div>正在等待 AI 编写 HTML 网页…</div>' +
      '<div class="s">一旦工作区生成或修改网页，右侧栏将自动加载页面并触发一次零按钮液态玻璃重构启动动画，完成后即恢复纯洁界面。</div>' +
      '</div><script>window.__LG_DSH_PREFIX__=' + JSON.stringify(PREFIX) + ';window.__SWARM_SRC__="__waiting__";window.__SWARM_SKIP__=true;<\/script>' +
      '<script src="' + PREFIX + '/__runtime.js"><\/script></body></html>';
  }

  const handler = (req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return send(req, res, 405, 'text/plain; charset=utf-8', 'Method Not Allowed', { Allow: 'GET, HEAD' });
      }
      const u = new URL(req.url || '/', 'http://local');
      if (u.pathname !== PREFIX && !u.pathname.startsWith(PREFIX + '/')) {
        u.pathname = PREFIX + (u.pathname === '/' ? '/' : u.pathname);
      }
      let rel;
      try { rel = decodeURIComponent(u.pathname.slice(PREFIX.length)); } catch (_) { rel = u.pathname.slice(PREFIX.length); }
      rel = rel.replace(/^\/+/, '');

      if (rel === '__runtime.js') return send(req, res, 200, 'application/javascript; charset=utf-8', runtime);
      if (rel === '__version') return send(req, res, 200, 'application/json; charset=utf-8', JSON.stringify({ v: fingerprint(scanAll()) }));
      if (rel === '__endpoint') return send(req, res, 200, 'application/json; charset=utf-8', JSON.stringify({ port: previewPort }));
      if (rel === 'market/index.json') return send(req, res, 200, 'application/json; charset=utf-8', market);

      const all = scanAll();
      const active = htmlFiles(all)[0] || null;
      const qFile = u.searchParams.get('file');

      if (rel === '') {
        const target = validTarget(qFile) || validTarget(pinned && pinned.rel) || (active && active.rel);
        if (!target) return send(req, res, 200, 'text/html; charset=utf-8', waitingHtml());
        const loc = PREFIX + '/' + String(target).split('/').map(encodeURIComponent).join('/');
        try { res.writeHead(302, { Location: loc, 'Cache-Control': 'no-store' }); res.end(); } catch (_) {}
        return;
      }

      if (/\.html?$/i.test(rel)) {
        const abs = relToAbs(rel);
        if (!abs) return send(req, res, 403, 'text/plain; charset=utf-8', 'Forbidden');
        let html;
        try { html = fs.readFileSync(abs, 'utf8'); } catch (_) { return send(req, res, 404, 'text/plain; charset=utf-8', 'Not Found: ' + rel); }
        return send(req, res, 200, 'text/html; charset=utf-8', injectHtml(html, rel));
      }

      const abs = relToAbs(rel);
      if (!abs) return send(req, res, 403, 'text/plain; charset=utf-8', 'Forbidden');
      let buf;
      try { buf = fs.readFileSync(abs); } catch (_) { return send(req, res, 404, 'text/plain; charset=utf-8', 'Not Found: ' + rel); }
      const ext = path.extname(abs).toLowerCase();
      return send(req, res, 200, MIME[ext] || 'application/octet-stream', buf);
    } catch (_) {
      try { res.writeHead(500); res.end(); } catch (e) {}
    }
  };

  ctx.effect(() => {
    let disposeRoute = () => {};
    let disposeObserved = () => {};
    try {
      const r = ctx.webServer && ctx.webServer.register({ kind: 'prefix', path: PREFIX, handler });
      if (typeof r === 'function') disposeRoute = r;
    } catch (_) {}
    try {
      const r = ctx.on && ctx.on('fs/observed', onObserved);
      if (typeof r === 'function') disposeObserved = r;
    } catch (_) {}

    let closed = false;
    try {
      let gp = 0;
      try {
        const raw = Number(ctx.webServer && ctx.webServer.port);
        if (Number.isFinite(raw) && raw > 0 && raw < 65534) gp = raw;
      } catch (_) {}
      const base = (gp > 0 ? gp : GUI_PORT) + 1;
      const candidates = [];
      for (let i = 0; i < 8; i++) candidates.push(base + i);
      candidates.push(0);
      const tryListen = (i) => {
        if (closed || i >= candidates.length) return;
        let srv;
        try { srv = http.createServer((rq, rs) => { handler(rq, rs); }); } catch (_) { return; }
        srv.on('error', () => {
          try { srv.close(); } catch (_) {}
          if (previewServer === srv) previewServer = null;
          tryListen(i + 1);
        });
        srv.listen(candidates[i], '127.0.0.1', () => {
          try {
            const addr = srv.address();
            if (addr && typeof addr === 'object') previewPort = addr.port;
          } catch (_) {}
        });
        previewServer = srv;
      };
      tryListen(0);
    } catch (_) { previewServer = null; }

    return () => {
      closed = true;
      try { disposeRoute(); } catch (_) {}
      try { disposeObserved(); } catch (_) {}
      previewPort = 0;
      try { if (previewServer) previewServer.close(); } catch (_) {}
      previewServer = null;
    };
  }, 'dsh-liquid-glass-cursors: preview route + sidebar loopback server');
}

function loadRuntime(root) {
  const candidates = [];
  try { candidates.push(new URL('./runtime.js', import.meta.url)); } catch (_) {}
  candidates.push(path.join(root, 'deepseek-harness-plugin', 'runtime.js'));
  for (const c of candidates) {
    try {
      const s = fs.readFileSync(c, 'utf8');
      if (s && s.length > 100) return s;
    } catch (_) {}
  }
  return '/* liquid-glass runtime unavailable */';
}

function loadPackageMeta(root) {
  const candidates = [];
  try { candidates.push(new URL('./package.json', import.meta.url)); } catch (_) {}
  candidates.push(path.join(root, 'deepseek-harness-plugin', 'package.json'));
  for (const c of candidates) {
    try {
      const meta = JSON.parse(fs.readFileSync(c, 'utf8'));
      if (meta && typeof meta.name === 'string' && typeof meta.version === 'string') return meta;
    } catch (_) {}
  }
  return { name: 'dsh-liquid-glass-cursors', version: '26.12.13' };
}

function loadIconData(root) {
  const candidates = [];
  try { candidates.push(new URL('./icon.svg', import.meta.url)); } catch (_) {}
  candidates.push(path.join(root, 'deepseek-harness-plugin', 'icon.svg'));
  for (const c of candidates) {
    try {
      const buf = fs.readFileSync(c);
      if (buf && buf.length > 0 && buf.length < 30000) {
        return 'data:image/svg+xml;base64,' + buf.toString('base64');
      }
    } catch (_) {}
  }
  return '';
}

function loadLocaleText(root) {
  const out = { en: '', zh: '' };
  const read = (lang) => {
    const candidates = [];
    try { candidates.push(new URL(`./locale/${lang}.json`, import.meta.url)); } catch (_) {}
    candidates.push(path.join(root, 'deepseek-harness-plugin', 'locale', `${lang}.json`));
    for (const c of candidates) {
      try {
        const j = JSON.parse(fs.readFileSync(c, 'utf8'));
        const d = j && j.meta && j.meta.description;
        if (typeof d === 'string' && d.trim()) return d.trim();
      } catch (_) {}
    }
    return '';
  };
  out.en = read('en');
  out.zh = read('zh');
  return out;
}

function marketIndex(pkg, iconData, localeText) {
  const name = String(pkg.name || 'dsh-liquid-glass-cursors');
  const version = String(pkg.version || '26.12.13');
  let ts = 1700000000;
  try {
    const st = fs.statSync(new URL('./package.json', import.meta.url));
    const s = Math.floor(st.mtimeMs / 1000);
    if (Number.isInteger(s) && s >= 0 && s < 1e11) ts = s;
  } catch (_) {}

  const lt = localeText || { en: '', zh: '' };
  const entry = {
    name,
    title: { en: 'Liquid Glass Cursors', zh: '液态玻璃游标重塑' },
    description: {
      en: lt.en || 'Zero-button Apple-style Liquid Glass cursor reconstruction animation for developing webpages.',
      zh: lt.zh || '为开发中的网页自动播放苹果风无色水晶液态玻璃游标重塑动画，零按钮、自动退场。',
    },
    versions: [{ version, publishTimestamp: ts, source: { type: 'npm' } }],
  };
  if (iconData) entry.icon = iconData;

  return JSON.stringify({
    format: 1,
    title: { en: 'Liquid Glass Cursors · Local Plugin', zh: '液态玻璃游标 · 本地插件' },
    description: {
      en: 'Locally installed DeepSeek Harness plugin serving in-memory Liquid Glass boot animations.',
      zh: '本地安装的 DeepSeek Harness 插件，内存级实时注入液态玻璃网页启动动画。',
    },
    plugins: [entry],
  });
}
