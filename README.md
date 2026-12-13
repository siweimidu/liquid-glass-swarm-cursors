# 液态玻璃流动鼠标重构页面动画（Liquid Glass Cursors v4.4.0）

> 液态玻璃流动鼠标重构页面动画（包含 **Chrome 浏览器扩展**、**中文 Agent Skill** 与 **DeepSeek Harness 官方规范插件**）—— 基于 [Kyant0/AndroidLiquidGlass](https://github.com/Kyant0/AndroidLiquidGlass) 苹果液态玻璃光学引擎与 [DhvanilPatel/swarm-cursors](https://github.com/DhvanilPatel/swarm-cursors) 协同重塑灵感全面重构：升级 **Rust → WebAssembly O(N) 500 并发游标内核**、**双宿主纯净录制模式（屏幕可见按钮 / 成片可隐藏）**、**128 BPM 清脆拨弦律动配乐与 2× 极速律动打字**、**天蓝与透明白玻璃双色图标**、**全站无死角 CSP / Tailwind v4 / SPA 兼容层**，以及 **DeepSeek Harness (`dsh`) Cordis 生态适配插件**。

![液态玻璃游标重塑本仓库实机演示](recordings/github-repo-demo.gif)

- 仓库实机高清录屏：[recordings/github-repo-demo.mp4](recordings/github-repo-demo.mp4) | 关键帧拼图：[recordings/sheet-github-repo-demo.png](recordings/sheet-github-repo-demo.png)
- **配乐与打字声试听**：**[试听 128 BPM 律动混音与高速连打（MP3）](recordings/groove-preview.mp3)** | [天蓝白玻璃双色新图标预览](recordings/icon-preview.png)
- 更多演示视频：[深色模式](recordings/demo-dark.mp4) · [浅色模式](recordings/demo-light.mp4) · [Hyperiux 真实站兼容演示](recordings/hyperiux-real-site.mp4) · [设置面板预览](recordings/options-preview.png)
- 三件套一键下载：**[GitHub Releases (`v4.4.0`)](https://github.com/siweimidu/liquid-glass-swarm-cursors/releases/latest)**（也可直接使用仓库 [`packages/`](packages/) 目录下的离线包）

![液态玻璃图标与扩展卡片预览](recordings/icon-preview.png)

---

## 核心升级与实测数据（v4.4.0）

1. **双宿主纯净录制模式（屏幕可见控制栏 · 视频纯净无按钮可选）**
   - 渲染架构拆分场景宿主（`[data-swarm-rebuild]`）与悬浮控制栏宿主（`[data-swarm-hud]`）。
   - 开启录制（点 `● 录制` 或按 **`R`**）默认启用 **「成片无栏」**：借助 Chrome Element Capture (`RestrictionTarget.fromElement`)，你在操作过程中**屏幕依然显示并可点击全部底部按钮**（滚动、倍速、音乐、打字声、停止录制），但导出的 MP4/WebM 视频画面中**自动剔除控制栏**且直接内嵌无损 Web Audio 128 BPM 配乐 + 机械打字声。
   - 若希望成片也保留液态玻璃控制栏，点击按钮右侧 **`成片无栏`** 切换为 **`成片含栏`**（或在扩展「选项」里永久勾选）。
2. **Rust/WASM 500 并发游标极速内核（`44,707` 字节 · 零堆分配）**
   - `rust-core/src/lib.rs` 采用 **64×64 O(N) 空间哈希网格**，最高支持 **512** 并发游标（`48 / 120 / 240 / 500` 四档）。
   - 真机实测：**120 游标 `41.5 µs` / 500 游标 `276.25 µs`**；Chrome 500 游标同屏满载有效帧率 **155.5 FPS**（中位帧时 **6.1 ms**，P95 **7.9 ms**，游标 DOM 节点数 **0**）。
3. **128 BPM 清脆拨弦律动 + 2× 极速律动打字（`groove-audio.js` + MV3 Offscreen）**
   - 128 BPM `Eadd9 → C#m7 → Aadd9 → B6` 切分毡槌拨弦与紧实短底鼓，网页打字速度提速约 **2 倍**，100% 保留上游机械键盘过滤白噪声并在正反拍实时施加 `1.24× / 0.82×` 律动重音。
   - 通过 MV3 Offscreen（`AUDIO_PLAYBACK`）长连接绕过网页 Autoplay / CSP 限制，点击扩展图标即响；音乐（`M`）与打字声（`K`）默认双开且独立可控。
4. **全站无死角兼容 + 天蓝透明白玻璃双色图标**
   - 支持 CSS Color 4（`lab()` / `oklch()` / `color-mix()`）、Trusted Types、`createImageBitmap(blob)` CSP 免疫解码与 SPA 内层滚动锁定，已在 `demo/index.html`、`github.com`、`tailwindcss.com`、`dash.cloudflare.com`、`vault.hyperiux.com` 实测 **`0 JS 异常 / 0 CSP 图像拦截`**。
5. **新增 DeepSeek Harness (`dsh`) 官方规范插件（`dsh-liquid-glass-cursors`）**
   - 严格遵循 `dsh.bundle`（`cordis.patch.yml` + `package.json` `dsh` 命名空间），为 DeepSeek Harness 提供配置生成、纯净录屏配方、一键部署音频 Skill 与 Web 端悬浮窗能力。

---

## 一、Chrome 浏览器扩展安装、快捷键与录制模式教程

### 1. 安装与升级扩展
1. 从 [**GitHub Releases (`v4.4.0`)**](https://github.com/siweimidu/liquid-glass-swarm-cursors/releases/latest) 或 [`packages/liquid-glass-swarm-extension.zip`](packages/liquid-glass-swarm-extension.zip) 下载并解压，确认得到直接包含 `manifest.json` 的 `swarm-rebuild` 文件夹。
2. Chrome 地址栏访问 `chrome://extensions/` → 打开右上角 **「开发者模式」** → 点击 **「加载已解压的扩展程序」** → 选中解压后的 `swarm-rebuild` 文件夹。
3. **升级覆盖**：如果此前安装过旧版，请解压覆盖原文件夹后，在 `chrome://extensions/` 点击 `Liquid Glass Cursors` 卡片右下角的 **刷新** 图标（更换图标/名称后工具栏图标可能需要重新固定一次）。

> **关于扩展 ID 说明**：Chrome 扩展 ID 由浏览器根据扩展密钥自动哈希生成（固定 32 位小写字母），无法手动自定义为短英文名；为此已将扩展名称精简为 **`Liquid Glass Cursors`**，卡片与工具栏一眼可辨。

### 2. 录制模式怎么用（推荐「屏幕可见按钮 · 视频纯净无按钮」）
1. 在任意普通网页点击扩展图标（或按 **`Alt + Shift + S`**）开启液态玻璃游标重塑动画。
2. 确认控制栏上的 **录制选项开关**：
   - **`成片无栏`（默认）**：你在录制过程中**屏幕依然显示控制栏并可随时点击操作**，但导出的视频里完全隐藏按钮（优先通过 Element Capture 仅捕获画布宿主实现，不支持的环境下自动切换隐藏/悬浮窗停止）。
   - **`成片含栏`**：点一下即可切换，录下的视频画面也会包含底部的液态玻璃控制栏。
   - 也可以右键扩展图标 → **「选项」→「纯净录制模式」** 设置默认偏好。
3. 点击底部控制栏的 **`● 录制`** 按钮（或直接按快捷键 **`R`**），在浏览器弹窗中选择 **「当前标签页」** 并确认分享，即可开始 **60fps 视频 + 无损内录 128 BPM 配乐及打字声**。
4. 按钮变为脉冲红点计时状态 **`● 停止 00:xx`**；再次点击该按钮、按 **`R`** 或直接按 **`Esc`** 退出时，浏览器会自动下载 `liquid-glass-cursors-YYYYMMDD-HHMMSS.mp4`（不支持 MP4 编码的浏览器环境自动降级为 `.webm`）。

### 3. 日常快捷键速查
| 按键 / 按钮 | 作用 |
| :--- | :--- |
| **`Alt + Shift + S`** | 启动 / 退出液态玻璃协同动画 |
| **`R`** / `● 录制` | 开始 / 停止录制高清成片并自动下载 |
| `成片无栏` / `成片含栏` | 切换导出视频中是否包含底部控制栏按钮 |
| `滚动` | 自动平滑向下滚动并重塑整页 |
| `1× / 2× / 3×` | 切换游标重塑倍率 |
| **`M`** / `音乐` | 单独开关 128 BPM 律动背景配乐（不影响打字声） |
| **`K`** / `打字声` | 单独开关机械打字与点击音效（不影响音乐） |
| **`H`** / `隐藏` | 在屏幕上暂时收起控制栏（鼠标移到底部边缘或按 `H` 恢复） |
| **`Esc`** / `×` | 退出动画并平滑恢复真实可交互网页 |

---

## 二、中文 Skill 压缩包（`dual-audio-channel-control-skill.zip`）使用教程

本压缩包将本扩展沉淀的 **Web Audio 双通道独立控制架构**（`musicOn: true` + `typingOn: true` 默认双开、双总线隔离、防爆音斜坡、Chrome MV3 Offscreen 绕过 Autoplay/CSP 规范）封装为即插即用的中文 Agent Skill，并自带零依赖混音基类 [`assets/dual-audio-mixer.js`](skills/dual-audio-channel-control/assets/dual-audio-mixer.js)。

### 1. 下载与目录结构校验
从 [**GitHub Releases (`v4.4.0`)**](https://github.com/siweimidu/liquid-glass-swarm-cursors/releases/latest) 或 [`packages/dual-audio-channel-control-skill.zip`](packages/dual-audio-channel-control-skill.zip) 下载并解压，确保目录结构完整如下（缺一不可）：
```text
dual-audio-channel-control/
├── SKILL.md                   # 中文 Skill 主规范、触发词与验收清单
└── assets/
    └── dual-audio-mixer.js    # 零依赖 Web Audio 双通道混音基类（DualAudioMixer）
```

### 2. 安装路径（按你使用的 AI 编码工具对应放置）
将解压出的 **`dual-audio-channel-control`** 整个文件夹复制到以下任一路径，重启或新开会话即刻生效：

- **Antigravity（全局 Skill，推荐）**：
  - Windows：`C:\Users\<你的用户名>\.agents\skills\dual-audio-channel-control\`
  - macOS / Linux：`~/.agents/skills/dual-audio-channel-control/`
- **Claude Code**：
  - 全局：`~/.claude/skills/dual-audio-channel-control/`
  - 仅当前项目：`<项目根目录>/.claude/skills/dual-audio-channel-control/`
- **Codex CLI / Cursor**：
  - `~/.codex/skills/dual-audio-channel-control/` 或 `<项目根目录>/.agents/skills/dual-audio-channel-control/`

> **偷懒提示**：如果你已经安装了下方第 3 节的 DeepSeek Harness 插件，也可以直接在对话里让 Agent 调用 `liquid_glass_install_skill` 工具自动安装到位。

### 3. 日常怎么触发与使用
1. **自然语言自动触发**：
   在新建对话中直接提如下任意需求，Agent 会自动加载 `SKILL.md` 并严格按规范实现：
   - *“帮我给这个网页动画加上背景音乐和打字音效，要求能单独关闭音乐或打字声，默认两个都开启，切换不能有爆音。”*
   - *“我的 Chrome 扩展点击图标后经常没声音，参考 dual-audio-channel-control Skill 改成 MV3 Offscreen 双通道音频。”*
2. **在前端 / 扩展代码里直接复用混音基类**：
   ```js
   import { DualAudioMixer } from "./assets/dual-audio-mixer.js"; // 或非模块全局引入

   const mixer = new DualAudioMixer({ musicOn: true, typingOn: true });
   mixer.init(); // 建议在点击手势或 Chrome MV3 offscreen.html 中初始化

   // 音乐走 musicBus（可配混响），交互/打字声走 sfxBus（干声不进混响）
   const pad = mixer.ctx.createOscillator();
   pad.connect(mixer.musicBus);

   const click = mixer.ctx.createBufferSource();
   click.connect(mixer.sfxBus);

   // 独立平滑静音切换并持久化
   mixer.toggleMusic();  // M 键：仅关/开背景音乐
   mixer.toggleTyping(); // K 键：仅关/开打字声
   ```
3. **常见排查**：
   - 如果对话里没触发：检查路径下是否直接存在 `SKILL.md`（不要多套一层 `dual-audio-channel-control-skill/dual-audio-channel-control/SKILL.md`）。
   - Chrome 扩展里没声音：确认 `manifest.json` 已加入 `"offscreen"` 权限且由后台 `ensureOffscreenAudio()` 创建 `AUDIO_PLAYBACK` 文档。

---

## 三、DeepSeek Harness (`dsh`) 插件（`dsh-liquid-glass-cursors-plugin.zip`）安装与使用教程

专为开源代理框架 [`deepseek-ai/deepseek-harness`](https://github.com/deepseek-ai/deepseek-harness) 打造的适配插件，符合 Cordis `dsh.bundle`（`manifestVersion: 1`）与 `@deepseek-ai/dsh-tools` 注册规范。

### 1. 下载与安装
从 [**GitHub Releases (`v4.4.0`)**](https://github.com/siweimidu/liquid-glass-swarm-cursors/releases/latest) 或 [`packages/dsh-liquid-glass-cursors-plugin.zip`](packages/dsh-liquid-glass-cursors-plugin.zip) 下载并解压出 `dsh-liquid-glass-cursors` 文件夹：

- **方式 A（CLI 安装）**：
  ```bash
  dsh plugin add ./dsh-liquid-glass-cursors
  ```
- **方式 B（手动写入 `cordis.patch.yml`）**：
  在 `~/.dsh/profiles/default/cordis.patch.yml` 中加入：
  ```yaml
  - insert:
    - id: liquid-glass-cursors
      name: "/你的绝对路径/dsh-liquid-glass-cursors/src/index.js"
      config:
        preset: clear
        theme: auto
        swarmDensity: dense
        recordShowHud: false   # false = 屏幕可见按钮，视频隐藏按钮
        musicOn: true
        typingOn: true
        enableWebButton: true
  ```

### 2. 插件内置能力
- **`liquid_glass_config` 工具**：由 Agent 生成/校验完整 `window.__swarmGlassConfig` 配置（密度、材质、双音频、录制模式）。
- **`liquid_glass_record_recipe` 工具**：输入任意网址，输出交互式纯净无按钮录屏指引与无头自动化脚本参数。
- **`liquid_glass_install_skill` 工具**：自动把 `dual-audio-channel-control` 中文 Skill 部署到你的 Agent 目录。
- **Web 端悬浮球（`src/web-client.js`）**：在 DSH Web 客户端右下角提供天蓝透明白玻璃按钮，一键切换 `成片无栏 / 成片含栏` 与下发配置。

---

## 目录结构与本地开发自测

```text
liquid-glass-swarm-cursors/
├── rust-core/                             # Rust WebAssembly 核心源码（no-alloc · O(N) 空间哈希）
├── swarm-rebuild/                         # Chrome Manifest V3 扩展源码（v4.4.0 双宿主纯净录制）
│   ├── manifest.json                      # 含 offscreen、wasm-unsafe-eval、assets/*.png 访问声明
│   ├── groove-audio.js                    # 128 BPM 律动配乐 + 节拍重音打字 + getMediaStream() 录制直录
│   ├── offscreen.html / offscreen-audio.js# MV3 Offscreen 音频外壳（默认双开，绕过页面限制）
│   ├── liquid-glass.js                    # 液态玻璃光学引擎与 Canvas2D 水晶游标精灵图集
│   ├── swarm.js                           # 双宿主分离 View、Element Capture 录制引擎、中文 HUD
│   ├── options.html / options.js          # 全中文设置面板（4 档密度 + 录制模式 + 双音频开关）
│   └── icons/                             # 天蓝与透明白玻璃双色扩展图标（16 / 32 / 48 / 128 RGBA）
├── deepseek-harness-plugin/               # DeepSeek Harness (dsh) 官方规范插件源码
├── skills/dual-audio-channel-control/     # 双通道独立音频控制中文 Skill
├── packages/                              # 开箱即用的 3 个成品压缩包（与桌面版同步）
├── demo/index.html                        # 本地离线演示页
├── recordings/                            # 仓库实机录屏、README GIF、试听音频与图标预览图
└── scripts/
    ├── build-wasm.mjs                     # 编译 Rust WASM 并烘焙 4 张位移 PNG
    ├── build-icons.mjs                    # 渲染并校验 16/32/48/128 液态玻璃图标
    ├── test-dsh-plugin.mjs                # DeepSeek Harness 插件单测
    ├── test-compat.mjs                    # 5 网站兼容 + 双宿主结构 + 0 蓝线自动化测试
    ├── bench-perf.mjs                     # 120 / 500 游标 Rust WASM 微基准与 rAF 帧率压测
    └── record-videos.mjs                  # Chrome CDP + FFmpeg 自动录屏验证脚本
```

本地全量验证命令：
```bash
node scripts/build-wasm.mjs      # 重新编译 Rust WASM 内核
node scripts/build-icons.mjs     # 重新渲染天蓝白玻璃扩展图标
node scripts/test-dsh-plugin.mjs # 校验 DeepSeek Harness 插件清单与 3 个内置工具
node scripts/test-compat.mjs     # 5 网站兼容 + 双宿主 + 录制按钮 + 0 蓝线核验
node scripts/bench-perf.mjs      # 运行 500 游标真机 FPS 压测
```

---

## 致谢

- 苹果液态玻璃折射/色散模型灵感：[Kyant0/AndroidLiquidGlass](https://github.com/Kyant0/AndroidLiquidGlass)
- 协同多游标页面重建思路：[DhvanilPatel/swarm-cursors](https://github.com/DhvanilPatel/swarm-cursors)
- 插件协议适配参考：[deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)
