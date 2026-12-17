# 光屿 Lumen · liquid-glass-page-boot 技能演示站

用 `liquid-glass-page-boot-skill.zip` 的 SKILL.md 两步法搭的网站：

1. `assets/liquid-glass-boot.js` 从 zip 的 `liquid-glass-page-boot/assets/liquid-glass-boot.js` 原样复制（436,889 B）。
2. `index.html` 的 `</body>` 前放配置 + `<script defer src="./assets/liquid-glass-boot.js"></script>`。

## 本地预览

```powershell
cd C:\Users\35238\Desktop\liquid-glass-demo-site
node serve.mjs
# 打开 http://127.0.0.1:8765/
```

页面打开会自动播放液态玻璃游标重塑开场（零按钮），约几秒建完后 450ms 自动退场，恢复可交互页面。

配置：`window.__swarmGlassConfig` = crystal / dense / auto；`__swarmBootConfig` autoExitMs 450 / soundOn false。
