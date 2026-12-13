/**
 * Liquid Glass Cursors · DeepSeek Harness 客户端 (Client half)
 *
 * 1. 向 /__dsh_liquid_glass__/__endpoint 请求备用环形端口，组装独立同源豁免预览 URL；
 * 2. 清理同一类失效浏览器标签后，在 DSH 右侧栏自动打开内置浏览器标签展示当前网页；
 * 3. 向 PluginMarket 注册本地 /market/index.json 索引以便在市场面板展示详情。
 */
window.__ModuleLoader__.load({
  id: 'dsh-liquid-glass-cursors',
  factory() {
    const PREFIX = '/__dsh_liquid_glass__';

    return {
      inject: [],
      apply(ctx) {
        let origin = '';
        try { origin = window.location.origin; } catch (_) {}
        const httpOrigin = origin && origin.indexOf('http') === 0 ? origin : '';
        let marketUrl = httpOrigin ? httpOrigin + PREFIX + '/market/index.json' : '';

        let disposed = false;
        let endpointReady = false;
        let endpointAttempts = 0;
        let endpointTimer = 0;
        let tabUrl = '';
        let opened = false;
        let cleaned = false;
        let revealTimer = 0;
        let revealAttempts = 0;
        let subscribeTimer = 0;
        let marketTimer = 0;
        let subscribeAttempts = 0;
        let marketAttempts = 0;
        let marketDone = false;
        let marketRemote = null;

        function fetchEndpoint() {
          if (disposed || endpointReady) return;
          try {
            window.fetch(PREFIX + '/__endpoint', { cache: 'no-store' })
              .then((r) => (r && typeof r.json === 'function' ? r.json() : null))
              .then((j) => {
                if (disposed || endpointReady) return;
                const p = j && Number(j.port);
                if (p && p > 0 && p < 65536) {
                  endpointReady = true;
                  tabUrl = 'http://127.0.0.1:' + p + PREFIX + '/';
                  marketUrl = 'http://127.0.0.1:' + p + PREFIX + '/market/index.json';
                  kick();
                  if (marketRemote) registerMarket(marketRemote);
                } else {
                  retryEndpoint();
                }
              })
              .catch(() => { retryEndpoint(); });
          } catch (_) {
            retryEndpoint();
          }
        }

        function retryEndpoint() {
          if (disposed || endpointReady) return;
          if (endpointAttempts++ < 60) {
            try { endpointTimer = window.setTimeout(fetchEndpoint, 250); } catch (_) {}
            return;
          }
          if (httpOrigin) {
            let u;
            try { u = new URL(httpOrigin); } catch (_) {}
            if (u) {
              endpointReady = true;
              tabUrl = 'http://localhost:' + (u.port || '80') + PREFIX + '/';
              kick();
            }
          }
        }
        fetchEndpoint();

        function cleanupStaleTabs(sr) {
          if (cleaned) return;
          cleaned = true;
          try {
            const inv = (sr.openTabs && typeof sr.openTabs.getSnapshot === 'function')
              ? sr.openTabs.getSnapshot() : null;
            if (!Array.isArray(inv) || typeof sr.closeIn !== 'function') return;
            const mine = inv.filter((t) => t && t.kind === 'browser' &&
              typeof t.contentId === 'string' && t.contentId.indexOf('sidebar://browser/') === 0);
            if (mine.length < 2) return;
            for (const t of mine) {
              try { sr.closeIn(t.sessionId, t.tabId); } catch (_) {}
            }
          } catch (_) {}
        }

        function reveal() {
          if (disposed || opened || !endpointReady || !tabUrl) return;
          let sr = null;
          let tabs = null;
          let browserReady = true;
          try { sr = ctx.get('sidebarRight') || ctx.sidebarRight; } catch (_) {}
          try { tabs = ctx.get('sidebarRightTabs') || ctx.sidebarRightTabs; } catch (_) {}
          try {
            browserReady = !tabs || typeof tabs.get !== 'function' || tabs.get('browser') !== undefined;
          } catch (_) { browserReady = true; }
          if (!sr || typeof sr.openTab !== 'function' || !browserReady) {
            if (revealAttempts++ < 60) {
              try { revealTimer = window.setTimeout(reveal, 250); } catch (_) {}
            }
            return;
          }
          try { cleanupStaleTabs(sr); } catch (_) {}
          try {
            sr.openTab('browser', { params: { url: tabUrl }, revealIfOpened: false });
            opened = true;
          } catch (_) {
            if (revealAttempts++ < 60) {
              try { revealTimer = window.setTimeout(reveal, 250); } catch (e2) {}
            }
          }
        }

        function kick() {
          if (disposed || opened || !endpointReady) return;
          try { if (revealTimer) window.clearTimeout(revealTimer); } catch (_) {}
          revealAttempts = 0;
          reveal();
        }

        function subscribe() {
          if (disposed) return;
          let remote = null;
          try { remote = ctx.get('remote') || ctx.remote; } catch (_) {}
          if (!remote || !remote.pluginMarket) {
            if (subscribeAttempts++ < 60) {
              try { subscribeTimer = window.setTimeout(subscribe, 400); } catch (_) {}
            }
            return;
          }
          registerMarket(remote);
        }

        async function registerMarket(remote) {
          if (disposed || marketDone) return;
          marketRemote = remote;
          if (!marketUrl) return;
          const pm = remote.pluginMarket;
          if (!pm || typeof pm.listIndexes !== 'function' || typeof pm.setIndexes !== 'function') {
            retryMarket(remote);
            return;
          }
          try {
            const r = await pm.listIndexes();
            const list = Array.isArray(r) ? r : (r && Array.isArray(r.indexes) ? r.indexes : null);
            if (!list) return;
            const urls = list.map((x) => (x && typeof x.url === 'string' ? x.url : '')).filter(Boolean);
            if (!urls.length) return;
            marketDone = true;
            const LOCAL = PREFIX + '/market/index.json';
            const cleanedUrls = urls.filter((u) => u.indexOf(LOCAL) === -1);
            const present = urls.some((u) => u === marketUrl || u.replace(/\/$/, '') === marketUrl.replace(/\/$/, ''));
            if (!present || cleanedUrls.length !== urls.length) {
              await pm.setIndexes(cleanedUrls.concat(marketUrl));
            }
          } catch (_) {
            marketDone = false;
            retryMarket(remote);
          }
        }

        function retryMarket(remote) {
          if (disposed || marketDone) return;
          if (marketAttempts++ < 20) {
            try { marketTimer = window.setTimeout(() => registerMarket(remote), 800); } catch (_) {}
          }
        }

        subscribe();

        try {
          ctx.effect(() => () => {
            disposed = true;
            for (const t of [endpointTimer, revealTimer, subscribeTimer, marketTimer]) {
              try { if (t) window.clearTimeout(t); } catch (_) {}
            }
          }, 'dsh-liquid-glass-cursors: built-in sidebar preview + market registration');
        } catch (_) {}
      },
    };
  },
});
