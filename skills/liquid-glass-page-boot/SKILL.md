---
name: liquid-glass-page-boot
description: 一句话为任意网页或前端项目的开屏启动效果加上苹果风无色水晶「液态玻璃游标重构动画」（零按钮、零入侵 DOM、动画播完自动退场恢复纯净可交互页面）。当用户对 Agent 说「给这个网页的启动效果加上液态玻璃游标重构动画」「给网页开场加液态玻璃游标动画」「页面启动时播放液态玻璃构建动画」「给前端项目加上开屏光标重塑动效」或「把 liquid-glass-boot.js 接入页面」时触发。
---

# 液态玻璃网页启动动画 · 一键接入技能（liquid-glass-page-boot）

本技能帮助你在 **不显示任何控制栏按钮、不修改页面视觉布局、不依赖外部 CDN** 的前提下，直接为任意静态网页或前端工程（HTML / React / Vue / Next.js / Vite）加上 **苹果风无色水晶「液态玻璃游标重构动画」** 作为页面首次打开时的启动动效。

## 核心特性
- **零按钮纯净画面**：自动设置 `window.__swarmBootMode = true`，全程不渲染底部控制栏与弹出菜单，动画完成后 `450ms` 自动消散，页面 100% 恢复真实可交互 DOM。
- **单文件零依赖**：自带 Rust/WASM 物理内核、`crystal` / `classic-glass` / `vision` / `sky-glass` 四种光标风格与透明像素标尺 + 透镜折射光学管线，体积约 346 KB，离线、无头环境或严格 CSP 页面均可运行。
- **开屏默认静音（合规无报错）**：遵守浏览器 Autoplay 政策，启动动画默认静音；如需配合点击后开启音乐/音效，可在配置中打开。

---

## 执行步骤（Agent 接到指令后按此两步完成）

### 第 1 步：复制单文件运行时到目标项目的静态目录
将本技能目录下的 `assets/liquid-glass-boot.js` 复制到用户目标网页或前端工程的静态资源目录中：
- 纯静态网页项目：复制到与 `index.html` 同级的目录（如 `./liquid-glass-boot.js` 或 `./assets/liquid-glass-boot.js`）。
- Vite / Next.js / React / Vue 工程：复制到 `public/liquid-glass-boot.js`（打包后对应 `/liquid-glass-boot.js`）。

### 第 2 步：在页面 HTML 中引入脚本
在目标 `index.html` 的 `<head>` 末尾或 `</body>` 之前插入以下标签（默认零配置即可运行，页面打开即自动播一次、播完自动退场）：

```html
<!-- 液态玻璃游标网页启动重塑动画（零按钮自动退场版） -->
<script defer src="./liquid-glass-boot.js"></script>
```

> 若复制到 Vite / Next.js 的 `public/` 目录，路径写成 `/liquid-glass-boot.js`（或尊重项目的 `base` 前缀）。

---

## 可选自定义配置（仅当用户明确提出风格/速度/音效要求时添加）

若用户需要更换光标外形（如天蓝玻璃、VisionOS）或调整退场延迟，**务必在 `<script defer src="./liquid-glass-boot.js"></script>` 之前**插入一段内联配置对象：

```html
<script>
  window.__swarmBootMode = true; // 保持 true：零按钮纯净启动模式
  window.__swarmBootConfig = {
    autoExitMs: 450,             // 全部区块建造完成后延迟退场毫秒数
    soundOn: false               // 页面无点击手势时保持 false；若要开启内置合成音可设为 true
  };
  window.__swarmGlassConfig = {
    preset: "clear",             // "clear" 水晶通透 | "frosted" 柔雾磨砂 | "minimal" 极简无尺
    theme: "auto",               // "auto" 自动适配深浅 | "light" 铂金白 | "dark" 黑曜灰
    cursorStyle: "crystal",      // "crystal" 无色水晶 | "classic-glass" 经典黑玻 | "vision" VisionOS | "sky-glass" 天蓝玻璃
    swarmDensity: "standard",    // "standard"(24) | "dense"(48) | "mega"(72) | "ultra"(120)
    cursorMin: 4,                // 最少游标数 (1..120)
    cursorMax: 32,               // 最多游标数 (1..120)
    skipIntro: false,            // 设为 true 可跳过开场绕图标旋转，直接开始建站
    soundPack: "groove",         // "groove" 动感律动 | "upstream" 原版空灵 | "lofi" Lo-Fi
    showRulers: true,
    refraction: true,
    dispersion: true,
    ripples: true
  };
</script>
<script defer src="./liquid-glass-boot.js"></script>
```

## 约束与验证清单
1. **禁止更改页面原 DOM 结构**：仅新增文件并挂载 `<script>`，不要改动原有页面 CSS 或业务逻辑。
2. **确认路径可访问**：若项目使用打包工具（如 Vite / Webpack），确保 `liquid-glass-boot.js` 位于 `public/` 或会被静态复制的目录，避免构建后 404。
3. **验证无按钮与退场**：打开页面确认只看到纯洁的液态玻璃游标建造过程（无底部 `.hud` 控制栏），建造结束后 `[data-swarm-rebuild]` 与遮罩完全移除且页面按钮/链接可正常点击。
