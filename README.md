# 液态玻璃流动鼠标重构页面动画（Liquid Glass Cursors v4.3.0）

> 液态玻璃流动鼠标重构页面动画（包含浏览器扩展和 Skill）—— 基于 [Kyant0/AndroidLiquidGlass](https://github.com/Kyant0/AndroidLiquidGlass) 苹果液态玻璃光学引擎与 [DhvanilPatel/swarm-cursors](https://github.com/DhvanilPatel/swarm-cursors) 协同重塑灵感全面重构：升级 **Rust → WebAssembly O(N) 500 并发游标内核**、**128 BPM 清脆拨弦律动配乐与 2× 极速律动打字**、**天蓝与透明白玻璃双色图标**、**全站无死角 CSP / Tailwind v4 / SPA 兼容层**，并附带 **全中文界面** 与 **中文 Agent Skill（`dual-audio-channel-control`）**。

![液态玻璃游标重塑本仓库实机演示](recordings/github-repo-demo.gif)

- 仓库实机高清录屏：[recordings/github-repo-demo.mp4](recordings/github-repo-demo.mp4) | 关键帧拼图：[recordings/sheet-github-repo-demo.png](recordings/sheet-github-repo-demo.png)
- **配乐与打字声试听**：**[试听 128 BPM 律动混音与高速连打（MP3）](recordings/groove-preview.mp3)** | [天蓝白玻璃双色新图标预览](recordings/icon-preview.png)
- 更多演示视频：[深色模式](recordings/demo-dark.mp4) · [浅色模式](recordings/demo-light.mp4) · [Hyperiux 真实站兼容演示](recordings/hyperiux-real-site.mp4) · [设置面板预览](recordings/options-preview.png)
- 成品压缩包一键下载：**[GitHub Releases (`v4.3.0`)](https://github.com/siweimidu/liquid-glass-swarm-cursors/releases/latest)**（也可直接使用仓库内 [`packages/`](packages/) 目录下的离线包）

![液态玻璃图标与扩展卡片预览](recordings/icon-preview.png)

---

## 核心升级与实测数据（v4.3.0）

1. **Rust/WASM 500 并发游标极速内核（`44,707` 字节 · 零堆分配）**
   - `rust-core/src/lib.rs` 编译为 `swarm-rebuild/wasm/swarm_core.wasm`，采用 **64×64 O(N) 空间哈希网格** 替代 O(N²) 两两遍历，支持最高 **512** 个并发游标（界面提供 `标准 48 / 密集 120 / 双百 240 / 五百 500` 四档）。
   - **批量仿射矩阵打包与硬件加速渲染**：Rust `pack_render_cursors` 直接将所有可视游标的 `(a, b, c, d, tx, ty, alpha, phase)` 写入零拷贝 `Float32Array` 缓冲区，配合离屏预渲染晶体精灵图集实现 **0 个游标 DOM 节点**、Hybrid Top-6 玻璃选框 + Canvas2D 溢出合批，以及 8 槽位复用徽章池。
   - **真机实测基准（Chrome 146 Headless GPU 管线）**：
     - Rust 内核微基准：120 游标 `step_boids_flock` **41.5 µs**；500 游标 `step_boids_flock` **276.25 µs**；500 游标 `pack_render_cursors` **19.75 µs**。
     - **500 游标同屏满载渲染**：有效帧率 **155.5 FPS**，单帧中位耗时 **6.1 ms**，P95 **7.9 ms**（游标 DOM 数量 **0**）。

2. **苹果液态玻璃光学引擎 4.0（厚弧边折射 · RGB 色散 · 半月高光）**
   - `scripts/build-wasm.mjs` 在编译阶段由 Rust 内核直接烘焙 4 张无损静态 PNG 位移贴图至 `swarm-rebuild/assets/disp-{pill,box-sq,box-wide,box-tall}.png`，配合陡峭弯月形厚弧边边缘放大（`edge_magnify`）、双通道 RGB 棱镜色散（`dispersionSpread = 0.18`）与上下双半月镜面高光，忠实还原参考级苹果液态玻璃通透质感。
   - **彻底消除异常伪影**：中性灰 `<feFlood>` 垫底消除边缘蓝线，取消居中浮动圆球（`.user-lens`），`.intro-lens` 保持网站自身 Favicon 原本自然配色，全部协同游标采用 100% 纯无色透明水晶箭头。

3. **全站零报错兼容（Cloudflare / GitHub / Tailwind v4 / Hyperiux / SPA）**
   - **Color 4 色彩解析兼容**：新增 `parseCssColor()` 离线 Canvas 像素回退解析器，兼容 Tailwind CSS v4 生成的 `lab()` / `oklch()` / `oklab()` / `color-mix()`，不再产生黑块或透明错色。
   - **严苛 CSP 与 Trusted Types 绕过**：SVG 滤镜位移贴图改由 `chrome.runtime.getURL("assets/disp-*.png")` 加载，截图裁剪与字体取色全程走 `<canvas>` + `createImageBitmap(blob)`（零 `data:` 图像注入与 `innerHTML` 字符串拼接）。
   - **五站实机兼容性测试全部通过（0 JS 异常 · 0 CSP 图像错误）**：已在 `demo/index.html`、`github.com`、`tailwindcss.com`、`dash.cloudflare.com` 与 `vault.hyperiux.com` 实测通过，SPA 内层滚动容器也可完整锁定重塑。

4. **128 BPM 清脆拨弦律动配乐 + 2× 极速律动打字（`groove-audio.js` + MV3 Offscreen 双引擎）**
   - **Apple 动效宣传片质感清脆拨弦 / 毡槌钢琴律动（[试听配乐](recordings/groove-preview.mp3)）**：128 BPM `Eadd9 → C#m7 → Aadd9 → B6` 四小节循环，剔除长延音与锯齿波刺耳声，使用切分毡槌拨弦音型（强弱拍力度起伏）、紧实短促底鼓、干脆木质响指与弹跳拨弦贝斯，元素落定奏出 E 大调五声晶莹音符。
   - **2× 极速网页打字 + 节拍重音原版机械键盘声**：将网页字符重塑协程 `*type()` 提速约 **2 倍**，放宽单帧连打与每秒 120 键爆发上限；100% 保留上游纯过滤白噪声 `tick` / `clack` 机械键音，并按 128 BPM 拍点相位施加 `1.24× / 0.82×` 强弱律动重音（`sfxBus` 1.45×）。
   - **MV3 Offscreen 点击必响 + 独立可控**：通过 `AUDIO_PLAYBACK` 后台离屏页 + `chrome.runtime.connect("swarm-audio")` 长连接绕过页面 Autoplay / CSP 限制；音乐（`M`）与打字声（`K`）默认均开启并支持独立一键静音。

5. **天蓝与透明白玻璃双色液态玻璃图标（16 / 32 / 48 / 128 RGBA）**
   - 由 `scripts/build-icons.mjs` 渲染：严格仅用 **天蓝色 + 透明白色玻璃** 两种配色（零紫粉或深黑杂质），内缘 `3.6px` 白色倒角高光弧 + 底部白色聚焦反光弧 + 半透白玻璃晶面指针，针对 16px 工具栏在深浅主题下做高对比描边强化。

---

## 目录结构

```text
liquid-glass-swarm-cursors/
├── rust-core/                             # Rust WebAssembly 核心源码（no-alloc · O(N) 空间哈希）
│   ├── Cargo.toml
│   └── src/lib.rs                         # 512 并发 Boids / 仿射矩阵打包 / 涟漪 / SDF 位移图
├── swarm-rebuild/                         # Chrome Manifest V3 扩展源码（v4.3.0 全中文界面）
│   ├── manifest.json                      # 含 offscreen、wasm-unsafe-eval、assets/*.png 访问声明
│   ├── wasm-bridge.js                     # Rust WASM 异步加载与 TypedArray 兜底桥接
│   ├── wasm/swarm_core.wasm               # 编译产物（44,707 字节）
│   ├── assets/disp-*.png                  # Rust 预烘焙的 4 张静态液态玻璃折射位移 PNG
│   ├── groove-audio.js                    # 共享 128 BPM 清脆拨弦律动与节拍重音机械打字声引擎
│   ├── offscreen.html / offscreen-audio.js# MV3 Offscreen 音频外壳（默认双开，绕过页面限制）
│   ├── liquid-glass.js                    # 液态玻璃 SVG 光学滤镜与 Canvas2D 水晶游标精灵图集
│   ├── swarm.js                           # Hybrid DOM+Canvas2D 引擎、CSP 安全采样、中文 HUD
│   ├── background.js                      # 后台控制与 Offscreen 音频生命周期管理
│   ├── options.html / options.js          # 全中文设置面板（48 / 120 / 240 / 500 四档密度）
│   └── icons/                             # 天蓝与透明白玻璃双色扩展图标（16 / 32 / 48 / 128 RGBA）
├── skills/
│   └── dual-audio-channel-control/        # 双通道独立音频控制中文 Skill（默认双开 + Offscreen 规范）
│       ├── SKILL.md
│       └── assets/dual-audio-mixer.js
├── packages/                              # 开箱即用的成品压缩包（与桌面版同步）
│   ├── liquid-glass-swarm-extension.zip   # Chrome 插件压缩包（v4.3.0）
│   └── dual-audio-channel-control-skill.zip # 中文 Skill 压缩包（v4.3.0）
├── demo/index.html                        # 本地离线演示页（支持 48 / 120 / 240 / 500 与明暗切换）
├── recordings/                            # 仓库实机录屏、README GIF、试听音频与图标预览图
└── scripts/
    ├── build-wasm.mjs                     # 编译 Rust WASM、烘焙 PNG 贴图并生成 wasm-bridge.js
    ├── build-icons.mjs                    # 生成 16/32/48/128 液态玻璃扩展图标与 icon-preview.png
    ├── test-compat.mjs                    # 5 网站兼容与 0 蓝线像素自动化核验脚本
    ├── bench-perf.mjs                     # 120 / 500 游标 Rust WASM 微基准与 rAF 帧率压测脚本
    └── record-videos.mjs                  # Chrome CDP + FFmpeg 自动录屏验证脚本
```

---

## 一、Chrome 扩展安装与使用指南

### 1. 安装扩展
1. 从 [**GitHub Releases (`v4.3.0`)**](https://github.com/siweimidu/liquid-glass-swarm-cursors/releases/latest) 或本仓库 [`packages/liquid-glass-swarm-extension.zip`](packages/liquid-glass-swarm-extension.zip) 下载并解压扩展包，确保解压后的目录内直接包含 `manifest.json`。
2. 打开 Chrome 浏览器地址栏访问 `chrome://extensions/`。
3. 打开右上角 **「开发者模式」**，点击左上角 **「加载已解压的扩展程序」**，选中刚刚解压的扩展文件夹即可（若之前装过旧版，请覆盖后点击扩展卡片上的刷新图标重载）。

> **关于扩展 ID 说明**：Chrome 扩展 ID 由浏览器根据密钥自动哈希生成（固定 32 位小写字母），本地加载与商店分发均无法手动自定义为短字符或英文名；为此现已将扩展名称精简为短英文 **`Liquid Glass Cursors`**，卡片与工具栏一眼可辨。

### 2. 日常操作与快捷键
在任意普通网页中：
- **启动 / 退出液态玻璃协同**：点击浏览器工具栏扩展图标，或按快捷键 **`Alt + Shift + S`**（点击即触发，音乐与打字声同时响起）。
- **底部悬浮 HUD 按钮与快捷键**：
  - **`滚动`**：点击左下角 `滚动` 自动平滑向下滚动并重塑整页内容。
  - **`1× / 2× / 3×`**：点击切换游标重塑倍率。
  - **`音乐` / `M`**：单独开关 128 BPM 清脆拨弦律动背景配乐（平滑淡入/淡出，不影响打字声）。
  - **`打字声` / `K`**：单独开关机械打字与交互音效（不影响音乐）。
  - **`隐藏` / `H`**：收起 / 恢复底部悬浮 HUD 工具栏。
  - **`×` / `Esc`**：退出重塑模式并恢复原网页。

### 3. 设置面板（含 500 并发游标开关）
右键点击扩展图标 → **「选项」**，可自由调整：
- **游标群规模（Rust/WASM O(N) 空间哈希内核）**：`标准 (48)` / `密集 (120)` / `双百 (240)` / `五百 (500)`
- **玻璃质感预设**：`水晶通透` / `柔雾磨砂` / `极简无尺`
- **表面光影极性**：`自动适配` / `浅色水晶` / `深色黑曜`
- **光学开关**：`边缘折射` / `双通道色散` / `像素标尺` / `晶莹涟漪`
- **默认音频策略**：`默认开启背景音乐` / `默认开启打字声`（两者出厂默认均开启）

### 4. 本地开发、编译与自测
如需自行修改 Rust 内核或运行全套测试：
```bash
node scripts/build-wasm.mjs    # 重新编译 Rust WASM 并烘焙 4 张位移 PNG
node scripts/build-icons.mjs   # 渲染并验证 16/32/48/128 液态玻璃图标
node scripts/test-compat.mjs   # 5 网站兼容 + Offscreen + 0 蓝线检查
node scripts/bench-perf.mjs    # 运行 500 游标真机 FPS 压测
```

---

## 二、中文 Skill 安装与使用指南（`dual-audio-channel-control`）

如果你也在开发网页动画、Web 应用或 Chrome 扩展，并希望同时合成分离的背景音乐与打字/交互音效，可直接安装本仓库提供的中文 Skill（内置 **默认双开 `musicOn: true` & `typingOn: true`** 与 **Chrome MV3 Offscreen (`AUDIO_PLAYBACK`) 绕过拦截** 强制规范）。

### 1. 安装 Skill
1. 从 [**GitHub Releases (`v4.3.0`)**](https://github.com/siweimidu/liquid-glass-swarm-cursors/releases/latest) 或 [`packages/dual-audio-channel-control-skill.zip`](packages/dual-audio-channel-control-skill.zip) 下载并解压。
2. 将解压后的 `dual-audio-channel-control` 文件夹复制到 Agent 的全局 Skill 目录：
   - Windows：`C:\Users\<你的用户名>\.agents\skills\dual-audio-channel-control\`
   - macOS / Linux：`~/.agents/skills/dual-audio-channel-control/`
3. 确认目录下直接存在 `SKILL.md` 与 `assets/dual-audio-mixer.js`。

### 2. 使用方式
- **自动触发**：在对话中提及“给网页/Chrome 扩展做背景音乐与打字音效、独立静音控制、点击扩展没声音改用 Offscreen、Web Audio 防爆音”时自动加载该 Skill 规范。
- **直接复用代码**：引入 `skills/dual-audio-channel-control/assets/dual-audio-mixer.js` 中的 `DualAudioMixer` 基类，即可获得默认双开、双总线防爆音淡入淡出、快捷键不冲突及 `chrome.storage` 持久化支持。

---

## 致谢

- 苹果液态玻璃折射/色散模型灵感：[Kyant0/AndroidLiquidGlass](https://github.com/Kyant0/AndroidLiquidGlass)
- 协同多游标页面重建思路：[DhvanilPatel/swarm-cursors](https://github.com/DhvanilPatel/swarm-cursors)
