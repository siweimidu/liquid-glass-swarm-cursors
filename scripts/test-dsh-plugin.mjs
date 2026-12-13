import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const PLUGIN_DIR = path.join(ROOT, "deepseek-harness-plugin");

(async () => {
  // 1. Verify package.json DSH manifest fields
  const pkg = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, "package.json"), "utf8"));
  assert.equal(pkg.name, "dsh-liquid-glass-cursors");
  assert.equal(pkg.dsh?.manifestVersion, 1);
  assert.equal(pkg.dsh?.bundle?.patch, "./cordis.patch.yml");
  assert.equal(pkg.dsh?.client?.platform, "web");

  // 2. Verify cordis.patch.yml syntax/structure
  const patchYml = fs.readFileSync(path.join(PLUGIN_DIR, "cordis.patch.yml"), "utf8");
  assert.match(patchYml, /- insert:/);
  assert.match(patchYml, /id:\s*liquid-glass-cursors/);
  assert.match(patchYml, /recordShowHud:\s*false/);

  // 3. Import main plugin & web client entry
  const pluginMod = await import("file:///" + path.join(PLUGIN_DIR, "src", "index.js").replace(/\\/g, "/"));
  const webMod = await import("file:///" + path.join(PLUGIN_DIR, "src", "web-client.js").replace(/\\/g, "/"));
  assert.equal(pluginMod.name, "liquid-glass-cursors");
  assert.equal(typeof webMod.mountLiquidGlassButton, "function");

  // 4. Run apply() with mock Cordis ctx.tools
  const registered = new Map();
  const mockCtx = {
    tools: {
      register(tool) {
        registered.set(tool.name, tool);
      },
    },
  };
  const applyRes = await pluginMod.apply(mockCtx, { swarmDensity: "ultra", recordShowHud: false });
  assert.deepEqual(applyRes.toolsRegistered, [
    "liquid_glass_config",
    "liquid_glass_record_recipe",
    "liquid_glass_install_skill",
  ]);
  assert.equal(registered.size, 3);

  // 5. Execute all 3 tools
  const cfgOut = await registered.get("liquid_glass_config").execute({ recordShowHud: false, swarmDensity: "mega" });
  assert.equal(cfgOut.config.swarmDensity, "mega");
  assert.equal(cfgOut.config.recordShowHud, false);
  assert.match(cfgOut.snippet, /window\.__swarmGlassConfig =/);

  const recOut = await registered.get("liquid_glass_record_recipe").execute({
    url: "https://github.com/siweimidu/liquid-glass-swarm-cursors",
    hideHudInVideo: true,
    format: "mp4",
  });
  assert.equal(recOut.hideHudInVideo, true);
  assert.equal(recOut.injectConfig.recordShowHud, false);
  assert.ok(recOut.interactiveSteps.length >= 4);

  const tmpSkillTarget = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-skill-test-"));
  const skillOut = await registered.get("liquid_glass_install_skill").execute({ targetDir: tmpSkillTarget });
  assert.equal(skillOut.installed, true);
  assert.ok(fs.existsSync(path.join(tmpSkillTarget, "dual-audio-channel-control", "SKILL.md")));
  fs.rmSync(tmpSkillTarget, { recursive: true, force: true });

  console.log("DSH_PLUGIN_TEST_OK:", JSON.stringify({
    name: pkg.name,
    version: pkg.version,
    tools: applyRes.toolsRegistered,
  }));
})();
