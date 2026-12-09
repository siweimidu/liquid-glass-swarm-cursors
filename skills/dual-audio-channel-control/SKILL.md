---
name: dual-audio-channel-control
description: 当网页应用、Chrome 扩展或交互动效使用 Web Audio API 同时合成背景音乐（旋律/氛围音）与打字/点击交互音效，且需要支持音乐与打字音效独立静音开关、防爆音斜坡切换、快捷键不冲突、浏览器自动播放解锁及状态持久化时使用。
---

# 双通道音频独立控制（音乐与交互音效解耦）

## 核心原则

Web Audio 合成引擎中，**背景音乐（旋律、和弦、环境氛围）**与**交互音效（打字声、点击声、吸附提示音）**必须从「路由拓扑、计算门控、防爆音包络、UI/快捷键」四层彻底解耦，禁止用单一布尔值或单条 `GainNode` 一刀切静音。

## 音频路由拓扑

两条独立增益总线在混响发送之后、动态压缩器之前汇合，确保互不串音、静音后混响尾音与直达声同步受控：

```
音乐合成源 (piano / pad / intro / finale) ──▶ [音乐混响发送] ──▶ musicBus (GainNode) ─┐
                                                                                        ├──▶ compressor ──▶ masterOut ──▶ destination
交互音效源 (key / clack / press / snap)   ──▶ [轻微空间反射] ──▶ sfxBus   (GainNode) ─┘
```

## 必须遵守的 7 条硬性规范

| 维度 | 正确做法 | 常见错误（严禁） |
| :--- | :--- | :--- |
| **1. 默认双开** | `DualAudioMixer` 与应用配置默认 `musicOn: true` 且 `typingOn: true`（音乐与打字声默认同时开启） | 初始化默认把其中一个静音，或漏传导致首次运行无声 |
| **2. 双重门控** | 每个通道同时具备「`GainNode` 实时平滑衰减」与「发声前 `readyMusic()` / `readyTyping()` 早期返回」 | 仅设增益为 0 却继续创建振荡器（白白消耗 CPU），或仅靠 `return` 却不断开已在振铃的长尾音 |
| **3. 防爆音斜坡** | 切换前调用 `gain.cancelScheduledValues(t)`，再用 `gain.setTargetAtTime(on ? 1 : 0, t, 0.035)` 平滑过渡 | 直接赋值 `gain.value = 0`（会导致波形截断产生明显“啪嗒”爆音） |
| **4. 混响隔离** | 音乐与打字音效若使用共享 `ConvolverNode`，必须各自在发送端或独立湿声通道受对应开关控制，或分接两路湿声增益后再进总线 | 所有声音直接注入全局 `verb` 并直连 `master`，导致关掉音乐后混响尾音仍在响或误关音效 |
| **5. 自动播放解锁 / Offscreen** | Chrome MV3 扩展优先申请 `"offscreen"` 权限在 `offscreen.html`（`reasons: ["AUDIO_PLAYBACK"]`）运行 `AudioContext`，100% 绕过网页自动播放拦截；独立网页则监听首次点击/按键并仅在开启通道被阻断时提示解锁 | 点击扩展图标后因网页无直接手势激活，导致 `AudioContext` 卡在 `suspended` 全程无声 |
| **6. 快捷键防冲突** | 全屏覆盖层模式下 `M` 切换音乐、`K` 切换打字声并阻止冒泡；非全屏普通网页下必须跳过 `INPUT` / `TEXTAREA` / `contentEditable` 焦点 | 裸绑全局 `keydown` 导致用户在输入框打字时误触发静音 |
| **7. 持久化同步** | 使用 `{ musicOn: true, typingOn: true }` 独立键持久化到 `chrome.storage.local`（扩展）或 `localStorage`（普通网页），初始化即读取恢复 | 只存一个 `soundOn` 字段，刷新页面后丢失单独开关偏好 |

## 标准实现骨架

完整可直接复用的零依赖双通道混音基类见：[dual-audio-mixer.js](assets/dual-audio-mixer.js)。

接入时只需按以下 4 步映射：
1. **总线初始化**：在 `AudioContext` 初始化时创建 `this.musicBus` 与 `this.sfxBus`，各自连入压缩器/总输出，并按 `this.musicOn`、`this.typingOn` 设置初始增益。
2. **分流发声节点**：
   - `piano()`、`pad()`、`intro()`、`start()`、`finale()` 等音乐/氛围方法顶部判断 `if (!this.readyMusic()) return;`，且输出接入 `this.musicBus`；
   - `key()`、`clack()`、`press()`、`grow()`、`snap()` 等打字/点击/交互提示方法顶部判断 `if (!this.readyTyping()) return;`，且输出接入 `this.sfxBus`。
3. **独立控制接口**：暴露 `setMusic(on)`、`setTyping(on)` 与 `toggleMusic()`、`toggleTyping()`，同时保留兼容全开/全关的 `setAll(on)`。
4. **独立 HUD 按钮与快捷键**：UI 中拆分为「音乐 (M)」与「打字声 (K)」两颗独立胶囊按钮，各自独立渲染高亮/静音状态。

## 验收检查清单

- [ ] 初始默认状态为「音乐开启 + 打字声开启」（`musicOn === true && typingOn === true`），扩展打开即响、不受网页 Autoplay 拦截。
- [ ] 关闭「音乐」后，旋律与背景和弦在 ~100ms 内平滑淡出且无爆音，同时打字声/点击声依然清脆可闻。
- [ ] 关闭「打字声」后，打字与点击滴答声静默且不再分配冗余 `BufferSource` 节点，同时背景音乐正常演奏。
- [ ] 当音乐与打字声均关闭时，不弹出多余的“点击启用声音”提示。
- [ ] 按 `M` 仅切换音乐、按 `K` 仅切换打字声，互不影响且刷新/重开后保留设置。
