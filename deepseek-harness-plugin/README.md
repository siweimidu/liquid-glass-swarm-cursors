# dsh-liquid-glass-cursors — DeepSeek Harness (`dsh`) 官方规范适配插件

本插件严格遵循 [`deepseek-ai/deepseek-harness`](https://github.com/deepseek-ai/deepseek-harness) 的 Cordis 插件与 `dsh.bundle` 清单规范，将 **Liquid Glass Cursors** 的网页重塑、纯净录屏与双通道音频 Skill 接入 DeepSeek Harness Agent 工具链与 Web 客户端。

## 一、安装方法

### 方式 A：CLI 安装（推荐）
将 `dsh-liquid-glass-cursors-plugin.zip` 解压后，在解压目录内执行：
```bash
dsh plugin add .
```
（或直接指向解压后的绝对路径 `dsh plugin add /path/to/dsh-liquid-glass-cursors`）

### 方式 B：通过 `cordis.patch.yml` 手动挂载
将本插件目录的 `cordis.patch.yml` 内容合并到你的配置档案（例如 `~/.dsh/profiles/default/cordis.patch.yml`）：
```yaml
- insert:
  - id: liquid-glass-cursors
    name: "/绝对路径/dsh-liquid-glass-cursors/src/index.js"
    config:
      preset: clear
      theme: auto
      swarmDensity: dense
      recordShowHud: false
      musicOn: true
      typingOn: true
      enableWebButton: true
```

## 二、内置 Agent 工具（3 个）

1. **`liquid_glass_config`**：根据需求生成或校验扩展配置 JSON 与页面注入片段（支持 `recordShowHud` 纯净录屏开关、`48/120/240/500` 密度及音乐/打字声独立开关）。
2. **`liquid_glass_record_recipe`**：输入目标网址与格式（`mp4` / `gif`），输出交互式纯净无栏录屏步骤以及离线自动化录制指令。
3. **`liquid_glass_install_skill`**：将配套中文 Skill（`dual-audio-channel-control`）一键部署到指定 Agent Skill 目录（默认 `~/.agents/skills/dual-audio-channel-control/`）。

## 三、Web 客户端悬浮胶囊（`src/web-client.js`）
在 DeepSeek Harness Web 端加载 `dsh.client.entry` 后，页面右下角会挂载天蓝透明白玻璃风格浮窗，点击即可切换「成片无栏 / 成片含栏」并向当前页面下发 `window.__swarmGlassConfig` 配置。
