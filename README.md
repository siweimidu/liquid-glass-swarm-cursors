# 液态玻璃流动鼠标重构页面动画（Liquid Glass Cursors v26.12.13）

> 液态玻璃流动鼠标重构页面动画（包含 **Chrome 桌面/移动端浏览器扩展**、**网页启动动画中文 Skill**、**双通道音频中文 Skill** 与 **DeepSeek Harness 侧边栏预览插件**）—— 基于 [Kyant0/AndroidLiquidGlass](https://github.com/Kyant0/AndroidLiquidGlass) 苹果液态玻璃光学引擎与 [DhvanilPatel/swarm-cursors](https://github.com/DhvanilPatel/swarm-cursors) 协同重塑灵感打造：具备 **右键扩展图标一键「重构页面并录屏」（默认无按钮+自动滚动至完成）**、**`0.2×/0.5×/1×/2×/3×` 五档倍速（默认 `0.5×`）**、**极简 `⋯` 双页签折叠菜单**、**标准 JSON/SVG 皮肤音效包导入**、**结构讲解模式**、**可选真实像素折射与声驱涟漪**、**Three.js/WebGL 实时镜像与 `position:sticky` 精准还原**，以及 **AI 改完 HTML 自动触发视觉冒烟质检** 的 DeepSeek Harness (`dsh`) 侧边栏插件。

![液态玻璃游标重塑本仓库实机演示](recordings/github-repo-demo.gif)

- 仓库实机高清录屏：[recordings/github-repo-demo.mp4](recordings/github-repo-demo.mp4) | 关键帧拼图：[recordings/sheet-github-repo-demo.png](recordings/sheet-github-repo-demo.png)
- **配乐与打字声试听**：**[试听 128 BPM 律动混音与高速连打（MP3）](recordings/groove-preview.mp3)** | [天蓝白玻璃双色新图标预览](recordings/icon-preview.png)
- 更多演示视频：[深色模式](recordings/demo-dark.mp4) · [浅色模式](recordings/demo-light.mp4) · [Hyperiux 真实站兼容演示](recordings/hyperiux-real-site.mp4) · [设置面板预览](recordings/options-preview.png)
- 四件套一键下载：**[GitHub Releases (`v26.12.13`)](https://github.com/siweimidu/liquid-glass-swarm-cursors/releases/latest)**（也可直接使用仓库 [`packages/`](packages/) 目录下的离线压缩包）

![液态玻璃图标与扩展卡片预览](recordings/icon-preview.png)

---

## 四个压缩包分别有什么用？该怎么用？（按需下载，无需全装）

| 序号 | 压缩包文件名 | 它是什么？有什么用？ | 适用人群与使用方式 |
| :---: | :--- | :--- | :--- |
| **1** | `liquid-glass-swarm-extension.zip` | **Chrome / 移动端浏览器扩展本体（v26.12.13）**。把当前浏览的任意网页瞬间变成苹果风液态玻璃游标群重塑现场（含 4 种光标、3 套音效、自由玩耍互动、成片无栏录屏）。 | **普通浏览/录屏玩家必装**。解压出 `swarm-rebuild/` → 打开 `chrome://extensions/` → 开开发者模式 → 加载已解压扩展。 |
| **2** | `liquid-glass-page-boot-skill.zip` | **「一句话给网页加液态玻璃开屏启动动画」中文 Skill**（自带零按钮单文件 `liquid-glass-boot.js`）。让 AI 帮你的网页项目一键加上开屏游标重建动画，**无底部控制栏、播完自动退场**。 | **网页/前端开发者使用 AI Agent（Antigravity / Claude Code / Codex / Cursor）时必装**。解压放到 `~/.agents/skills/`（或 `~/.claude/skills/`），然后直接说 **「给这个网页的启动效果加上液态玻璃游标重构动画」**。 |
| **3** | `dual-audio-channel-control-skill.zip` | **「网页双通道独立音频控制」中文 Skill**（与游标动画无关）。沉淀了本扩展 **音乐 + 打字音效独立静音开关、防爆音斜坡与 MV3 Offscreen 绕过 Autoplay** 的工程规范与 `DualAudioMixer` 基类。 | **想在其他网页/扩展项目里复用“音乐和打字声分开开关、不卡顿不爆音”机制的开发者按需安装**。解压放到 `~/.agents/skills/` 后向 AI 提双音频需求即可。 |
| **4** | `dsh-liquid-glass-cursors-plugin.zip` | **DeepSeek Harness (`dsh`) 侧边栏预览插件**。AI 写/改网页时，自动在 Harness 右侧边栏以**零按钮液态玻璃启动动画**逐块画出网页，画完自动退场；修改代码自动重播。 | **DeepSeek Harness 用户专用**。解压后在 DSH 执行 `plugin_manager install_bundle <绝对路径>` 或图形界面导入本地包。 |

> **一句话区分 #2 和 #3**：**想要网页开场加液态玻璃游标重构动画 → 只装第 2 个（`liquid-glass-page-boot-skill.zip`）**；第 3 个（`dual-audio-channel-control-skill.zip`）只是一份音频总线开发规范 Skill，专管音乐/音效双开与防爆音。

---

## v26.12.13 核心特性与说明

1. **极简折叠控制栏（`⋯` 双页签菜单，功能强大且零冗余）**
   - 底部主控制栏精简为状态进度、**`滚动`**、**`● 录制`**、完成后显现 **`结构讲解` / `重播` / `返回页面`**、**`⋯`**、**`✕`**（已移除冗余按钮）。
   - 点开 **`⋯`** 展开 **「常用控制 | 高级功能」** 双页签悬浮玻璃面板：
     - **常用控制**：`0.2× / 0.5×（默认）/ 1× / 2× / 3×` 五档倍速、最少/最多游标对称滑块（`1–120`，杜绝闲置乱逛）、3 套音效风格 + 独立音量、4 种光标外形、`点击波纹`、`跳过开场`、`录屏滚动`（默认开）、`成片无栏`（默认无按钮）。
     - **高级功能**：**结构讲解模式**（一键悬浮展示 `<header>`、`<h1>`、`<canvas>` 等真实标签/尺寸/字体）、**可扩展皮肤/音效包**（支持导入 W3C 标准 `.svg` 光标或官方 JSON 扩展包并内置示例模板下载）、**真实像素折射**（默认关闭，采样背景真实像素透镜折射）、**声驱涟漪**（默认关闭，音频频谱驱动玻璃律动与波纹）。
   - **一键「重构页面并录屏」**：右键点击浏览器工具栏扩展图标即可选择 **「重构页面并录屏」**，默认自动开启无按钮纯净录屏与自动滚动，整页建站完成后自动停止并导出视频。
   - **深度页面兼容修复**：彻底修复 GitHub `README` 等 `position: sticky` 吸顶栏漂浮错位问题；新增 WebGL / Three.js（`preserveDrawingBuffer: false`）`captureStream` 实时画面镜像 + 首帧截图双保险。
2. **移动端浏览器与窄屏全面适配**
   - `options.html` 与底部控制栏内置 `< 600px / 720px` 响应式排版与 iOS/Android 安全区域（`env(safe-area-inset-bottom)`）避让，在手机浏览器中不换行溢出、自动适度降低游标密度保障 60fps 流畅度，并原生支持 **单指触控跟随、轻触爆发与拖拽框选**。
3. **4 种液态玻璃光标外形随心切换**
   - **`无色水晶`（`crystal`，默认）**：纯透亮玻璃内腔与高光棱缘。
   - **`经典黑玻`（`classic-glass`）**：深邃黑曜玻璃内核 + 亮白金属描边。
   - **`Vision`（`vision`）**：VisionOS 悬停透镜环 + 精准微指针。
   - **`天蓝玻璃`（`sky-glass`）**：天蓝通透冰晶 + 纯白高光。
4. **3 套音频风格包 + 本地/外置自定义音源**
   - **`动感律动`（`groove`）**：128 BPM `Eadd9 → C#m7 → Aadd9 → B6` 拨弦 + 紧实底鼓 + 2× 律动键轴声。
   - **`原版空灵`（`upstream`）**：104 BPM E 大调空灵玻璃钢琴 + 3.2 秒混响 + 原版机械键轴白噪声敲击。
   - **`Lo-Fi 夜晚`（`lofi`）**：96 BPM Cmaj9 暖柔电钢琴 + 低噪软击。
   - **独立音量 & 自定义音源**：支持独立滑动调节音乐/打字音量，并在扩展设置中上传 **<= 2MB 本地音频** 或粘贴 **外置音频直链 URL**（支持实时热更新至 Offscreen / Web Audio）。
5. **DeepSeek Harness (`dsh`) AI 自动视觉冒烟质检**
   - 配套 **`liquid-glass-page-boot`** 中文 Skill：直接对 Agent 说 **「给这个网页的启动效果加上液态玻璃游标重构动画」**，无需显示任何按钮，网页打开即播放重构动画并在完成后 `450ms` 自动退场恢复干净网页。
   - **`dsh-liquid-glass-cursors`** 插件在 AI 写完/改完 HTML 后自动播放一次重建动画作为「视觉冒烟测试」，并自动巡检白屏、水平溢出、破损图片、核心区块尺寸塌陷与 JS 运行时报错，右上角以极简液态玻璃胶囊实时汇报质检结果。

---

## 一、Chrome 浏览器扩展安装与使用教程（`liquid-glass-swarm-extension.zip`）

### 1. 安装与升级扩展
1. 从 [**GitHub Releases (`v26.12.13`)**](https://github.com/siweimidu/liquid-glass-swarm-cursors/releases/latest) 或 [`packages/liquid-glass-swarm-extension.zip`](packages/liquid-glass-swarm-extension.zip) 下载并解压，确认得到包含 `manifest.json` 的 `swarm-rebuild` 文件夹。
2. Chrome 地址栏访问 `chrome://extensions/` → 打开右上角 **「开发者模式」** → 点击 **「加载已解压的扩展程序」** → 选中解压后的 `swarm-rebuild` 文件夹（移动端可选支持 Chromium 扩展的 Android 浏览器，如 Kiwi Browser / Mises Browser）。
3. **升级覆盖**：解压覆盖原文件夹后，在 `chrome://extensions/` 点击卡片右下角 **刷新** 按钮即可。

### 2. 录制模式（屏幕可见控制栏 · 视频纯净无按钮可选）
1. 在网页点击扩展图标（或按 **`Alt + Shift + S`**）启动液态玻璃重塑。
2. 打开 **`⋯`** 面板确认 **`成片无栏`**（默认）或切换 **`成片含栏`**。
   - **`成片无栏`**：你在屏幕上**始终看到控制栏与按钮**（可正常点停止、切音频、点自由玩耍），但借助 Element Capture 技术，导出的视频文件**完全不含底部控制栏**。
3. 点击底部 **`● 录制`**（或按 **`R`**），选择 **「当前标签页」** 开始 60fps 视频 + 内录双通道音频；再次点击或按 **`R` / `Esc`** 自动下载 `.mp4`（或 `.webm`）。

### 3. 快捷键速查
| 按键 / 按钮 | 作用 |
| :--- | :--- |
| **`Alt + Shift + S`** | 启动 / 退出当前标签页的液态玻璃重塑 |
| **`R`** / `● 录制` | 开始 / 停止录制高清成片并导出视频 |
| **`⋯`** | 展开/收起悬浮设置菜单（倍速、3 套音频风格、音量、4 种光标、录制选项） |
| **`M`** / `音乐` | 单独开关背景音乐（不影响打字音效） |
| **`K`** / `打字声` | 单独开关打字与点击音效（不影响背景音乐） |
| **`H`** / `隐藏栏` | 暂隐控制栏（指针贴近底边或再按 `H` 恢复） |
| **`自由玩耍`** | 完成后接管游标：跟随、点击爆发、拖拽框选、右键/双击切漩涡 |
| **`Esc`** / `✕` | 平滑退场恢复真实网页 |

---

## 二、Skill 压缩包安装与一句话使用教程

> 提供两款开箱即用的中文 Skill，下载解压后放到对应 AI Agent 的技能目录即可生效：
> - **Antigravity（全局）**：`C:\Users\<用户名>\.agents\skills\<技能文件夹名>\`（macOS/Linux 为 `~/.agents/skills/`）
> - **Claude Code**：`~/.claude/skills/<技能文件夹名>/` 或 `<项目>/.claude/skills/<技能文件夹名>/`
> - **Codex / Cursor**：`~/.codex/skills/<技能文件夹名>/` 或 `<项目>/.agents/skills/<技能文件夹名>/`

### Skill 1：网页启动液态玻璃动画（`liquid-glass-page-boot-skill.zip`）
解压得到 `liquid-glass-page-boot/`（内含 `SKILL.md` 与单文件零依赖运行时 `assets/liquid-glass-boot.js`）。
- **日常一句话触发**：直接对 Agent 说：
  > **“给这个网页的启动效果加上液态玻璃游标重构动画。”**
- **Agent 会自动完成**：将 `liquid-glass-boot.js` 复制到目标网页或 `public/` 目录，在 `index.html` 中插入 `<script defer src="./liquid-glass-boot.js"></script>`。打开网页即自动播放零按钮苹果风水晶游标重塑动画，播完后 `450ms` 自动消散、无任何底部控制栏残留，零侵入页面原有结构。

### Skill 2：双通道独立音频控制（`dual-audio-channel-control-skill.zip`）
解压得到 `dual-audio-channel-control/`（内含 `SKILL.md` 与 `assets/dual-audio-mixer.js`）。
- **日常触发**：*“给这个网页动画加上背景音乐和打字音效，音乐和打字声可以单独开关，默认都开启。”*
- **效果**：内置 `musicBus` + `sfxBus` 双总线隔离、防爆音斜坡切换、Autoplay 自动解锁、`localStorage` 状态记忆及 Chrome MV3 Offscreen 长连接规范。

---

## 三、DeepSeek Harness (`dsh`) 插件安装与使用教程（`dsh-liquid-glass-cursors-plugin.zip`）

本插件（`dsh-liquid-glass-cursors` v26.12.13）参照 DeepSeek Harness 侧边栏实时预览架构实现：在 AI 编写或更新 HTML 网页时，Harness 右侧栏会自动打开预览地址并**以零按钮液态玻璃游标动画构建页面**，源码零改动、动画播完自动恢复交互，文件每次修改自动重播。

### 1. 安装方式
从 [**GitHub Releases (`v26.12.13`)**](https://github.com/siweimidu/liquid-glass-swarm-cursors/releases/latest) 或 [`packages/dsh-liquid-glass-cursors-plugin.zip`](packages/dsh-liquid-glass-cursors-plugin.zip) 下载并解压出 `dsh-liquid-glass-cursors` 目录（内含 `package.json`、`index.js`、`client.js`、`runtime.js`、`cordis.patch.yml`、`icon.svg`、`locale/`）：

- **方式 A：Harness 命令一行安装（推荐）**
  在 DeepSeek Harness 中执行 `plugin_manager install_bundle` 指向解压后的插件目录绝对路径：
  ```text
  plugin_manager install_bundle C:\你的路径\dsh-liquid-glass-cursors
  ```
- **方式 B：DeepSeek Harness 桌面端图形界面导入**
  打开 DeepSeek Harness → 进入 **插件 / 扩展管理（Plugins）** → 选择 **安装本地扩展包（Install Local Bundle）** → 选中解压后的 `dsh-liquid-glass-cursors` 文件夹并启用。

### 2. 日常使用说明
- **全自动零按钮演示**：安装并启用后无需点击任何开关。每当工作区产生或修改 `.html` / `.css` / `.js` / 图片文件时，Harness 右侧侧边栏浏览器会自动载入 `http://127.0.0.1:<port>/__dsh_liquid_glass__/` 并播放无按钮液态玻璃重构启动动画；完成后 450ms 自动淡出，保留纯净可交互页面。
- **指定外部项目目录**：如需预览非当前默认目录，启动 Harness 前设置环境变量 `$env:LG_CURSORS_ROOT="C:\你的网页项目"`（macOS/Linux 用 `export LG_CURSORS_ROOT=/your/path`）。

---

## 目录结构与本地开发自测

```text
liquid-glass-swarm-cursors/
├── rust-core/                             # Rust WebAssembly 核心源码（no-alloc · O(N) 空间哈希）
├── swarm-rebuild/                         # Chrome Manifest V3 扩展源码（v26.12.13 桌面/移动双端通用）
│   ├── manifest.json                      # MV3 清单（v26.12.13）
│   ├── groove-audio.js                    # 3 套风格包 + 独立音量 + 自定义本地/外置音源解码
│   ├── offscreen.html / offscreen-audio.js# MV3 Offscreen 音频文档（绕过页面 Autoplay/CSP 限制）
│   ├── liquid-glass.js                    # 液态玻璃光学引擎与 4 套风格光标图集
│   ├── swarm.js                           # 双宿主分离 View、⋯ 折叠面板、触控与自由玩耍模式、启动模式
│   ├── options.html / options.js          # 响应式中文设置面板（4 种光标/3 套音效/上传本地音频/外置URL）
│   └── icons/                             # 天蓝与透明白玻璃双色图标（16 / 32 / 48 / 128 RGBA）
├── dist/liquid-glass-boot.js              # 单文件零依赖网页启动动画运行时（346 KB）
├── deepseek-harness-plugin/               # DeepSeek Harness (dsh) 侧边栏预览插件
├── skills/
│   ├── liquid-glass-page-boot/            # 一句话加网页启动液态玻璃动画（中文 Skill）
│   └── dual-audio-channel-control/        # Web Audio 双通道独立控制（中文 Skill）
├── packages/                              # 开箱即用 4 个成品压缩包（同步上传至 Desktop 与 GitHub Release）
└── scripts/
    ├── build-wasm.mjs                     # 编译 Rust WASM 并烘焙位移 PNG
    ├── build-icons.mjs                    # 渲染天蓝白玻璃图标
    ├── build-boot.mjs                     # 打包 dist/liquid-glass-boot.js 与 DSH runtime.js
    ├── test-dsh-plugin.mjs                # DeepSeek Harness 插件 HTTP 路由与注入集成测试
    ├── test-compat.mjs                    # 桌面端 / 移动端 / 零按钮启动模式 / 全站兼容性浏览器测试
    └── bench-perf.mjs                     # 120 / 500 游标 Rust WASM 与 rAF 帧率压测
```

本地验证命令：
```bash
node scripts/build-boot.mjs      # 生成单文件网页启动动画包与 DSH 运行时
node scripts/test-dsh-plugin.mjs # 测试 DeepSeek Harness 插件路由、端口、版本指纹与内存注入
node scripts/test-compat.mjs     # 桌面端折叠菜单 + 移动端 390x844 + 零按钮启动模式 + 兼容站测试
node scripts/bench-perf.mjs      # 运行 500 游标真机性能压测
```

---

## 致谢

- 苹果液态玻璃折射/色散模型灵感：[Kyant0/AndroidLiquidGlass](https://github.com/Kyant0/AndroidLiquidGlass)
- 协同多游标页面重建思路：[DhvanilPatel/swarm-cursors](https://github.com/DhvanilPatel/swarm-cursors)
- 插件协议与侧边栏预览参考：[deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)
