# dsh-liquid-glass-cursors · DeepSeek Harness 侧边栏液态玻璃游标插件

`dsh-liquid-glass-cursors`（v26.12.17）是面向 **DeepSeek Harness (dsh)** 的原生插件包：在 AI 开发或修改任意网页时，Harness 右侧栏浏览器会自动打开当前开发页，**从空白蓝图用苹果风无色水晶「液态玻璃游标群」把页面一笔一笔搭建出来**——**零按钮、不侵入源码文件、完成后 450ms 自动退场恢复纯净可交互页面**，只在 HTML / CSS / JS / 图片等静态资源再次修改时自动重播。

---

## 安装方式（DeepSeek Harness）

### 方式一：命令行一键安装（推荐）

1. 解压 `dsh-liquid-glass-cursors-plugin.zip` 到任意固定目录（例如 `C:\Users\你的用户名\Plugins\dsh-liquid-glass-cursors`），或直接使用本仓库的 `deepseek-harness-plugin/` 目录绝对路径。
2. 在 DeepSeek Harness 对话框或工具调用中执行 `plugin_manager`：

```text
plugin_manager install_bundle C:\绝对路径\dsh-liquid-glass-cursors
```

安装完成后 Harness 会热加载扩展并激活内置右侧预览服务。

### 方式二：Harness 桌面端图形界面导入

1. 打开 DeepSeek Harness -> 右侧或顶部菜单打开 **扩展 / 插件管理（Plugins）**。
2. 点击 **从本地目录 / 本地扩展包导入（Install Local Bundle）**。
3. 选择解压后的 `dsh-liquid-glass-cursors` 文件夹（包含 `package.json`、`index.js`、`client.js`、`cordis.patch.yml`）。
4. 确认启用开关处于打开状态即可。

---

## 使用体验与效果说明

1. **打开网页即播，完全零按钮**：当工作区存在 HTML 页面时，右侧边栏会自动加载内存预览地址 `http://127.0.0.1:<port>/__dsh_liquid_glass__/`。页面先显现自适应液态玻璃标尺，随后无色水晶游标群飞入框选并逐字重塑页面内容。
2. **播完即走，纯净无遮挡**：全部元素落位完成约 450ms 后，标尺与游标自动消散，留下 100% 干净可交互的真实网页，界面没有任何控制栏按钮。
3. **自动监听修改重播**：AI 每当新增或编辑 `.html` / `.css` / `.js` / 图片文件，`/__version` 指纹会自动变化并刷新触发下一次构建动画；磁盘上的源代码保持零改动。
4. **外置指定项目目录**：若希望指向特定本地网页工程目录，可在启动 DeepSeek Harness 前设置环境变量：

```powershell
$env:LG_CURSORS_ROOT = "C:\path\to\your\web-project"
```
