/*
 * DeepSeek Harness (dsh) 液态玻璃流动鼠标插件主入口（Cordis 插件规范）
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const name = "liquid-glass-cursors";
export const inject = { optional: ["tools"] };

export const DEFAULT_DSH_CONFIG = Object.freeze({
  preset: "clear",
  theme: "auto",
  swarmDensity: "dense",
  recordShowHud: false,
  musicOn: true,
  typingOn: true,
  enableWebButton: true,
});

const VALID_PRESETS = new Set(["clear", "frosted", "minimal"]);
const VALID_THEMES = new Set(["auto", "light", "dark"]);
const VALID_DENSITIES = new Set(["standard", "dense", "mega", "ultra"]);

const SKILL_MD_FALLBACK = `---
name: dual-audio-channel-control
description: 当网页应用、Chrome 扩展或交互动效使用 Web Audio API 同时合成背景音乐（旋律/氛围音）与打字/点击交互音效，且需要支持音乐与打字音效独立静音开关、防爆音斜坡切换、快捷键不冲突、浏览器自动播放解锁及状态持久化时使用。
---

# 双通道独立音频控制（音乐 / 打字音效分离）

## 硬性强制规范
1. **默认双开（除非用户显式要求默认关闭某一路）**：\`musicOn: true\` 与 \`typingOn: true\` 必须同时默认开启。
2. **Chrome 扩展必须采用 MV3 Offscreen (\`AUDIO_PLAYBACK\`)**：点击扩展图标后立即发声，不得受目标网页 Autoplay / CSP 策略阻断。
3. **双总线物理隔离 + 防爆音斜坡**：使用 \`musicBus\` 与 \`sfxBus\` 各自 \`setTargetAtTime(val, t, 0.035)\` 平滑切换；打字声不进混响保持干脆。
`;

export function normalizeConfig(base = {}, patch = {}) {
  const src = { ...DEFAULT_DSH_CONFIG, ...base, ...patch };
  return {
    preset: VALID_PRESETS.has(src.preset) ? src.preset : "clear",
    theme: VALID_THEMES.has(src.theme) ? src.theme : "auto",
    swarmDensity: VALID_DENSITIES.has(src.swarmDensity) ? src.swarmDensity : "dense",
    refraction: typeof src.refraction === "boolean" ? src.refraction : true,
    dispersion: typeof src.dispersion === "boolean" ? src.dispersion : true,
    showRulers: typeof src.showRulers === "boolean" ? src.showRulers : src.preset !== "minimal",
    ripples: typeof src.ripples === "boolean" ? src.ripples : true,
    musicOn: typeof src.musicOn === "boolean" ? src.musicOn : true,
    typingOn: typeof src.typingOn === "boolean" ? src.typingOn : true,
    recordShowHud: typeof src.recordShowHud === "boolean" ? src.recordShowHud : false,
  };
}

function wrapTool(def, defineFn) {
  return typeof defineFn === "function" ? defineFn(def) : def;
}

export function createPluginTools(pluginConfig = {}, defineFn = null) {
  const cfgTool = wrapTool(
    {
      name: "liquid_glass_config",
      description:
        "生成并校验 Liquid Glass Cursors Chrome 扩展配置（支持纯净录制模式 recordShowHud、48/120/240/500 游标密度、128 BPM 音乐与机械打字声独立开关）。",
      parameters: {
        preset: { type: "string", description: "材质预设: clear | frosted | minimal" },
        theme: { type: "string", description: "光影极性: auto | light | dark" },
        swarmDensity: { type: "string", description: "游标数量档位: standard(48) | dense(120) | mega(240) | ultra(500)" },
        recordShowHud: { type: "boolean", description: "录制视频时是否保留底部控制栏（false=用户屏幕可见但视频纯净无按钮）" },
        musicOn: { type: "boolean", description: "是否默认开启 128 BPM 背景律动配乐" },
        typingOn: { type: "boolean", description: "是否默认开启机械打字与点击音效" },
      },
      async execute(args = {}) {
        const merged = normalizeConfig(pluginConfig, args);
        const snippet = `window.__swarmGlassConfig = ${JSON.stringify(merged)};`;
        return {
          config: merged,
          snippet,
          summary: `已生成配置：密度=${merged.swarmDensity}，录制视频${merged.recordShowHud ? "包含控制栏" : "纯净无按钮"}，音乐=${merged.musicOn ? "开" : "关"}，打字声=${merged.typingOn ? "开" : "关"}。`,
        };
      },
    },
    defineFn
  );

  const recordTool = wrapTool(
    {
      name: "liquid_glass_record_recipe",
      description:
        "针对指定网页生成 Liquid Glass Cursors 的纯净无按钮录屏操作指引与自动化 CDP 录制脚本参数。",
      parameters: {
        url: { type: "string", required: true, description: "要录制液态玻璃重塑动画的目标网址" },
        hideHudInVideo: { type: "boolean", description: "是否在导出视频中隐藏底部按钮（默认 true）" },
        format: { type: "string", description: "导出格式: mp4 | gif（默认 mp4）" },
        density: { type: "string", description: "游标密度: standard | dense | mega | ultra" },
      },
      async execute(args = {}) {
        const url = String(args.url || "").trim();
        if (!/^https?:\/\//i.test(url)) {
          throw new Error("请提供以 http:// 或 https:// 开头的完整目标网址");
        }
        const hideHudInVideo = args.hideHudInVideo !== false;
        const format = args.format === "gif" ? "gif" : "mp4";
        const density = VALID_DENSITIES.has(args.density) ? args.density : (pluginConfig.swarmDensity || "dense");
        const injectConfig = normalizeConfig(pluginConfig, {
          swarmDensity: density,
          recordShowHud: !hideHudInVideo,
        });
        return {
          url,
          format,
          hideHudInVideo,
          injectConfig,
          interactiveSteps: [
            "1. 点击浏览器工具栏 Liquid Glass Cursors 图标（或按 Alt+Shift+S）启动动画。",
            `2. 确认底部控制栏「${hideHudInVideo ? "成片无栏" : "成片含栏"}」状态符合预期（你屏幕始终可见并可点击所有按钮）。`,
            "3. 点击「● 录制」或按快捷键 R，选择「当前标签页」开始无损直录画面 + 128 BPM 音乐/打字声。",
            "4. 动画完成后再次按 R 停止，自动保存高清成片。",
          ],
          headlessCommand: `node scripts/record-videos.mjs`,
        };
      },
    },
    defineFn
  );

  const skillTool = wrapTool(
    {
      name: "liquid_glass_install_skill",
      description:
        "在指定目录下部署双通道独立音频控制中文 Skill（dual-audio-channel-control），供 DeepSeek Harness / Codex / Antigravity 直接加载使用。",
      parameters: {
        targetDir: { type: "string", description: "目标 Skill 安装父目录（默认 ~/.agents/skills）" },
        dryRun: { type: "boolean", description: "仅返回部署计划与目录结构，不实际写入磁盘" },
      },
      async execute(args = {}) {
        const baseDir = args.targetDir
          ? path.resolve(String(args.targetDir))
          : path.join(os.homedir(), ".agents", "skills");
        const destSkillDir = path.join(baseDir, "dual-audio-channel-control");
        const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
        const repoSkillDir = path.resolve(pluginRoot, "..", "skills", "dual-audio-channel-control");
        const hasRepoSkill = fs.existsSync(path.join(repoSkillDir, "SKILL.md"));

        if (args.dryRun) {
          return {
            dryRun: true,
            destSkillDir,
            sourceFound: hasRepoSkill,
            files: ["SKILL.md", "assets/dual-audio-mixer.js"],
          };
        }

        fs.mkdirSync(path.join(destSkillDir, "assets"), { recursive: true });
        if (hasRepoSkill) {
          fs.copyFileSync(path.join(repoSkillDir, "SKILL.md"), path.join(destSkillDir, "SKILL.md"));
          if (fs.existsSync(path.join(repoSkillDir, "assets", "dual-audio-mixer.js"))) {
            fs.copyFileSync(
              path.join(repoSkillDir, "assets", "dual-audio-mixer.js"),
              path.join(destSkillDir, "assets", "dual-audio-mixer.js")
            );
          }
        } else {
          fs.writeFileSync(path.join(destSkillDir, "SKILL.md"), SKILL_MD_FALLBACK, "utf8");
        }
        return {
          installed: true,
          destSkillDir,
          skillMdPath: path.join(destSkillDir, "SKILL.md"),
        };
      },
    },
    defineFn
  );

  return [cfgTool, recordTool, skillTool];
}

export async function apply(ctx, config = {}) {
  let defineFn = null;
  try {
    const mod = await import("@deepseek-ai/dsh-tools");
    if (mod && typeof mod.defineTool === "function") defineFn = mod.defineTool;
  } catch (_) {}

  const tools = createPluginTools(config, defineFn);
  if (ctx && ctx.tools && typeof ctx.tools.register === "function") {
    for (const t of tools) ctx.tools.register(t);
  }
  return { name, toolsRegistered: tools.map((t) => t.name) };
}

export default { name, inject, DEFAULT_DSH_CONFIG, normalizeConfig, createPluginTools, apply };
