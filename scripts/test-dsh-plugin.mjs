import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoDir = path.resolve(__dirname, "..");
const pluginDir = path.join(repoDir, "deepseek-harness-plugin");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-lg-test-"));
const sampleHtml = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>Demo</title></head><body><h1>Hello Liquid Glass</h1></body></html>`;
fs.writeFileSync(path.join(tmpDir, "index.html"), sampleHtml, "utf8");

process.env.LG_CURSORS_ROOT = tmpDir;

const mod = await import(pathToFileURL(path.join(pluginDir, "index.js")).href);
assert.equal(mod.PREFIX, "/__dsh_liquid_glass__");
assert.deepEqual(mod.inject, ["webServer"]);

let registeredHandler = null;
let observedHandler = null;
const cleanups = [];

const mainSrv = http.createServer((req, res) => {
  if (registeredHandler) return registeredHandler(req, res);
  res.writeHead(404);
  res.end();
});
await new Promise((r) => mainSrv.listen(0, "127.0.0.1", r));
const mainPort = mainSrv.address().port;

const mockCtx = {
  webServer: {
    port: mainPort,
    register({ kind, path: p, handler }) {
      assert.equal(kind, "prefix");
      assert.equal(p, mod.PREFIX);
      registeredHandler = handler;
      return () => { registeredHandler = null; };
    },
  },
  on(ev, fn) {
    if (ev === "fs/observed") observedHandler = fn;
    return () => { observedHandler = null; };
  },
  effect(fn) {
    const dispose = fn();
    if (typeof dispose === "function") cleanups.push(dispose);
  },
};

mod.apply(mockCtx);
assert.ok(registeredHandler, "webServer route should register");
assert.ok(observedHandler, "fs/observed listener should register");

// Simulate AI observing write to index.html
observedHandler({ displayPath: path.join(tmpDir, "index.html") }, { kind: "present" });

// Poll /__endpoint until alternate loopback server binds
let previewPort = 0;
for (let i = 0; i < 30; i++) {
  const res = await fetch(`http://127.0.0.1:${mainPort}${mod.PREFIX}/__endpoint`);
  assert.equal(res.status, 200);
  const json = await res.json();
  if (json.port > 0) {
    previewPort = json.port;
    break;
  }
  await new Promise((r) => setTimeout(r, 40));
}
assert.ok(previewPort > 0 && previewPort !== mainPort, `expected alternate port > 0, got ${previewPort}`);

// Verify routes via alternate preview port
const verRes = await fetch(`http://127.0.0.1:${previewPort}${mod.PREFIX}/__version`);
assert.equal(verRes.status, 200);
const ver1 = (await verRes.json()).v;
assert.ok(ver1 && ver1.includes("index.html"), `unexpected version fingerprint: ${ver1}`);

const rtRes = await fetch(`http://127.0.0.1:${previewPort}${mod.PREFIX}/__runtime.js`);
assert.equal(rtRes.status, 200);
const rtText = await rtRes.text();
assert.ok(rtText.length > 100000 && rtText.includes("LiquidGlassGroove"), "runtime.js incomplete");

const mktRes = await fetch(`http://127.0.0.1:${previewPort}${mod.PREFIX}/market/index.json`);
assert.equal(mktRes.status, 200);
const mkt = await mktRes.json();
assert.equal(mkt.format, 1);
assert.equal(mkt.plugins[0].name, "dsh-liquid-glass-cursors");
assert.equal(mkt.plugins[0].versions[0].version, "26.12.13");

const redirRes = await fetch(`http://127.0.0.1:${previewPort}${mod.PREFIX}/`, { redirect: "manual" });
assert.equal(redirRes.status, 302);
assert.equal(redirRes.headers.get("location"), `${mod.PREFIX}/index.html`);

const pageRes = await fetch(`http://127.0.0.1:${previewPort}${mod.PREFIX}/index.html`);
assert.equal(pageRes.status, 200);
const html = await pageRes.text();
assert.ok(html.includes('window.__swarmBootMode=true'), "missing zero-button boot flag");
assert.ok(html.includes(`window.__LG_DSH_PREFIX__="${mod.PREFIX}"`), "missing DSH prefix flag");
assert.ok(html.includes(`src="${mod.PREFIX}/__runtime.js"`), "missing runtime script tag");
assert.ok(html.includes("html.__lg_boot body{opacity:0!important}"), "missing boot anti-flash snippet");

// Modify index.html and confirm version fingerprint changes
fs.writeFileSync(path.join(tmpDir, "index.html"), sampleHtml.replace("Hello", "Hello v2"), "utf8");
const ver2Res = await fetch(`http://127.0.0.1:${previewPort}${mod.PREFIX}/__version`);
const ver2 = (await ver2Res.json()).v;
assert.notEqual(ver2, ver1, "version fingerprint should change on file edit");

for (const fn of cleanups) fn();
await new Promise((r) => mainSrv.close(r));
fs.rmSync(tmpDir, { recursive: true, force: true });

console.log(`PASS test-dsh-plugin (main=${mainPort}, preview=${previewPort}, ver=${ver1} -> ${ver2})`);
