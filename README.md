<p align="center">
  <img src="build/icon.png" width="96" height="96" alt="拾光折图标" />
</p>

<h1 align="center">拾光折 · Glitter Fold</h1>

<p align="center">融合幕布式大纲与 eDiary 日记的本地优先笔记应用</p>

<p align="center">
  <strong>版本</strong> v1.3.0 &nbsp;·&nbsp;
  <strong>平台</strong> Windows / Android &nbsp;·&nbsp;
  <strong>数据</strong> 仅本机存储，完全离线
</p>

---

## 简介

拾光折（Glitter Fold）是一款本地优先的大纲笔记与日记应用：

- 用**幕布式大纲**梳理思路：无限层级、折叠、拖拽排序、待办、节点备注、图片、表格、代码块与引用
- 用**思维导图**从不同角度查看同一份内容，用 **Markdown 模式**编辑与预览
- 用**日记**记录每一天：时光轴、月历、标签、分组与「历史上的今天」
- 支持从**幕布**与 **eDiary** 导入旧内容，保留层级、备注、待办、日期、标签与图片
- 提供 **Windows 桌面端**（Electron）与 **Android App**（Capacitor），所有数据保存在本机，不需要账号、后端或联网同步

「拾光」谐音「时光」，也指拾取微光（Glitter）；「折」代表幕布的折叠功能——在折叠的时光里，珍藏每一缕微光。

## 功能特性

### 大纲编辑

- 无限层级大纲：`Enter` 新建节点、`Tab` / `Shift+Tab` 缩进与提升、`Alt+↑↓` 调整顺序、拖拽移动节点
- 折叠 / 展开节点，待办状态（未完成 / 已完成 / 普通节点）切换
- 节点备注面板：备注随文档自动保存，并进入全文搜索
- 富文本行内样式：加粗、斜体、下划线、删除线、行内代码、链接、文字颜色、高亮、清除格式
- 块类型：引用、代码块（语法高亮、语言选择、复制代码、自动换行）、图片（本地资源按 SHA-256 去重）、表格
- Markdown 快捷输入：
  - ```` ```lang ```` + `Enter` 转为对应语言代码块（自动识别 `js` / `ts` / `py` 等别名）
  - `> ` + 空格转为引用
  - `[]` + 空格转为待办
  - 行内 `**粗体**`、`*斜体*`、`` `代码` ``、`~~删除线~~`
- 粘贴多行 Markdown / 缩进大纲文本时自动解析为大纲节点

### 多视图

- **大纲 / 思维导图 / Markdown** 三视图随时切换
- 思维导图支持折叠、缩放，可导出 PNG / SVG
- Markdown 模式：桌面端左侧源码 + 右侧实时预览，移动端「编辑 / 预览」切换；修改自动同步回大纲并保存，可一键复制 Markdown 原文
- 节点备注在 Markdown 中以 `> [!NOTE]` 表示；文字颜色、高亮等富文本样式在 Markdown 模式下以纯文本显示

### 日记

- 按日期写日记，支持月历点选日期、时光轴回看、补写往期日记
- 日记标签与分组、按标签 / 分组筛选
- 「历史上的今天」回顾往年同一天
- 笔记与日记统一参与全文搜索、收藏与备份

### 笔记合并与富文本复制粘贴（v1.3.0）

- **合并笔记**：从侧栏「我的文档」工具按钮、折叠侧栏图标或首页「最近」区的「合并笔记」进入
  - 勾选两篇及以上笔记，调整合并顺序，编辑新笔记标题
  - 每篇原笔记标题作为分组节点，层级、行内样式、待办、备注、代码块语言、图片与表格完整保留
  - 标签取并集，默认保存到首篇笔记所在文件夹
  - 可选「合并后把原笔记移入回收站」，原笔记可在回收站恢复
- **跨笔记复制粘贴保留格式**：全选复制笔记 A 粘贴到笔记 B 时保留全部格式与结构
  - 支持整篇复制、行内部分选区粘贴及剪切
  - 粘贴时自动刷新节点 ID、展开折叠节点，避免重复节点冲突
  - 剪贴板同时写入自定义 MIME 与 HTML 内嵌结构，HTML 回退路径同样保留格式
  - 纯文本 / Markdown 粘贴行为保持不变

### 整理与检索

- 文件夹（支持多级、移动、重命名、删除到回收站）
- 标签、收藏、根目录 / 文件夹文档列表
- 全文搜索（`Ctrl+K`）：覆盖标题、正文、节点备注与代码块，点击结果直接定位节点
- 回收站：文档与文件夹可恢复或彻底删除

### 导入

- **幕布**：
  - 账号读取：在内置的幕布官方页面由本人登录后读取文件夹与文档，不保存密码
  - 导出文件导入：支持 OPML / Markdown，保留层级、备注、待办并本地化图片
- **eDiary**：
  - 直连 `.edf` 日记本（eDiary 4.4.4+ 内置 MCP，只读操作，不改动原日记本），保留日期、标签、分组与文档目录，支持去重跳过与副本模式
  - 导出文件导入：Markdown / HTML / TXT / RTF，可选文件夹保留目录层级，从文件名或标题识别日期，相对路径图片本地化（RTF 降级为纯文本并给出提示）
- 统一导入中心（幕布 / eDiary 双标签页），支持后台任务、暂停、继续、重试失败项与导入报告
- 移动端不支持直连幕布 / eDiary，可通过备份迁移或直接导入 Markdown / OPML

### 备份与导出

- **完整备份**：`拾光折备份-日期.zip`，包含全部文件夹、笔记、日记、标签与图片资源（搜索索引在恢复时自动重建）
  - 备份格式 `glitterfold-backup` v2（`manifest.json` + `assets/<sha256>.<ext>`），新旧版本双向兼容
  - 桌面端每日自动备份一次，保留最近 7 份；从备份恢复前会自动留存当前数据快照
- **单文档导出**：Markdown / OPML / JSON（`glitterfold-document` v2）
  - 桌面端导出 Markdown 时图片复制到 `<文档名>.assets/` 目录
  - 移动端导出 Markdown 含本地图片时自动打包为 zip，通过系统分享面板保存或发送
- **思维导图导出**：PNG / SVG

### 跨端与数据安全

- 桌面端数据位于本机 `%APPDATA%\GlitterFold`，移动端位于应用私有目录
- 无后端、无遥测、无账号体系，不主动上传任何数据
- 编辑自动保存（桌面端约 600ms 防抖，关闭窗口前同步落盘；移动端切后台 / 锁屏 / 页面隐藏前自动保存）
- 支持电脑 ↔ 手机手动备份迁移，见「跨端数据迁移」

## 快捷操作

### 大纲编辑

| 操作 | 快捷方式 |
| --- | --- |
| 新建节点 / 拆分当前节点 | `Enter`（空节点按 `Enter` 新建子节点） |
| 在当前节点下方新建同级节点 | `Ctrl + Enter` |
| 缩进为上一节点的子节点 | `Tab` |
| 提升为上一级节点 | `Shift + Tab` |
| 上移 / 下移节点 | `Alt + ↑` / `Alt + ↓` |
| 撤销 / 重做 | `Ctrl + Z` / `Ctrl + Shift + Z` |
| 切换待办 | 工具栏待办按钮，或输入 `[]` + 空格 |
| 转为代码块 | 输入 ```` ```lang ```` + `Enter`，或工具栏「切换为代码块」 |
| 转为引用 | 输入 `> ` + 空格，或工具栏「切换为引用」 |
| 全局搜索 | `Ctrl + K` |

### 移动端

- 顶栏 + 抽屉式侧栏；编辑时底部操作条支持提升、缩进、新节点、待办、备注、插图片、删除
- 备注面板为底部抽屉；Markdown 模式为「编辑 / 预览」单栏切换
- 系统返回键依次关闭弹窗 / 抽屉 → 回到首页 → 退出应用

## 快速开始

### 环境要求

| 用途 | 要求 |
| --- | --- |
| 开发 / 运行 / 测试 | Node.js 24+（已在 Node 24.9 验证，需支持内置 `node:sqlite`）、npm |
| Windows 打包 | Windows 10/11 x64（NSIS 安装包） |
| Android 打包 | JDK 21、Android SDK（compileSdk / targetSdk 37，build-tools 37） |

### 安装依赖与开发

```bash
npm install

# 启动 Electron 开发模式
npm run dev

# 类型检查
npm run typecheck

# 运行全部单元测试
npm test
```

### 生产构建与预览

```bash
npm run build
npm start
```

## 打包安装包

### Windows 安装包（NSIS）

```bash
npm run dist
```

产物位于 `release/GlitterFold-Setup-<version>.exe`（x64 NSIS 安装包，未配置代码签名）。

如果网络无法直连 GitHub 下载 Electron / NSIS 工具，可使用镜像：

```bash
ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ \
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
npx electron-builder --win nsis --x64
```

PowerShell 下对应写法：

```powershell
$env:ELECTRON_BUILDER_BINARIES_MIRROR = "https://npmmirror.com/mirrors/electron-builder-binaries/"
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
npx electron-builder --win nsis --x64
```

> 如打包输出的 `release/win-unpacked` 被其他进程占用，可用 `--config.directories.output=<临时目录>` 输出到别处，再把安装包复制回 `release/`。

### Android 安装包（APK）

1. 安装 JDK 21 与 Android SDK（platform 37 及对应 build-tools）
2. 在 `android/local.properties` 中配置 `sdk.dir=...`，或设置环境变量 `ANDROID_HOME`
3. 构建调试版 APK：

```bash
npm run mobile:apk
```

脚本会依次执行 `vite build -c vite.mobile.config.ts`、`cap sync android` 与 Gradle `assembleDebug`，产物位于：

```text
android/app/build/outputs/apk/debug/app-debug.apk
```

发布时建议复制并按版本命名到 `release/GlitterFold-Android-<version>-debug.apk`。

> 调试版 APK 使用 debug 签名，可直接安装体验。正式发布前请配置自己的签名 keystore，在 `android/app/build.gradle` 中添加 `signingConfigs` 后执行 `cd android && gradlew.bat assembleRelease`（macOS / Linux 使用 `./gradlew assembleRelease`）。

### 发布新版本时同步修改

- `package.json` 的 `version`
- `android/app/build.gradle` 的 `versionCode` 与 `versionName`
- `CHANGELOG.md`
- 移动端兜底版本号（`src/mobile/api.ts`）；实际构建会读取 `package.json` 注入 `__GF_APP_VERSION__`

## 数据存储与隐私

### 桌面端

| 内容 | 路径 |
| --- | --- |
| 应用数据根目录 | `%APPDATA%\GlitterFold` |
| SQLite 数据库 | `%APPDATA%\GlitterFold\data\app.db` |
| 图片资源 | `%APPDATA%\GlitterFold\data\assets\<sha256 前两位>\<sha256>.<ext>` |
| 备份目录 | `%APPDATA%\GlitterFold\backups\`（每日自动备份 `auto-YYYY-MM-DD.zip`，保留 7 份；恢复前自动生成 `pre-restore-*.zip`） |

可在「备份与设置」中查看数据目录、打开数据目录、清理导入缓存。调试 / 测试时可通过环境变量 `GF_USER_DATA` 覆盖数据根目录。

### 移动端

- 数据库与图片保存在 Android 应用私有目录（SQLite 数据库名 `glitterfold`，schema v2）
- 卸载应用会清除本机数据，建议定期在「备份与设置 → 备份到文件（.zip）」导出备份

### 备份格式

- 完整备份：zip 内含 `manifest.json`（`format: "glitterfold-backup"`、`version: 2`、文件夹 / 文档 / 资源表与版本信息）以及 `assets/<sha256>.<ext>` 文件
- 单文档 JSON：`format: "glitterfold-document"`、`version: 2`，包含标题、类型、日记字段、标签与 ProseMirror 文档结构
- 数据库 schema v2：文件夹、文档（笔记 / 日记）、资源、搜索索引、导入任务与设置表

## 跨端数据迁移

电脑与手机之间通过备份文件手动互通，无需服务器：

- **电脑 → 手机**：电脑端「备份与设置 → 导出完整备份（.zip）」得到 `拾光折备份-日期.zip` → 传到手机 → App「导入文件 / 恢复备份 → 从备份恢复」
- **手机 → 电脑**：App「备份与设置 → 备份到文件（.zip）」分享或保存 zip → 传到电脑 → 桌面端「备份与设置 → 从备份恢复」
- **单文档**：两端均支持导出 / 导入 Markdown、OPML；桌面端还支持 JSON

备份包含文件夹、笔记、日记、标签与图片资源；恢复会替换当前数据（恢复前自动保留一份当前数据快照）。桌面端与移动端共享跨端核心层 `src/core`，结构保持兼容。

## 项目结构

```text
.
├── build/                     应用图标与安装包资源（icon.png / icon.ico）
├── src/
│   ├── shared/                两端共享的类型与大纲工具（ProseMirror 模型、树遍历、克隆等）
│   ├── core/                  跨端核心层：SQL 驱动抽象、WorkspaceRepo、资源服务、
│   │                          文档解析/导出、备份、Markdown 互转、笔记合并、剪贴板结构
│   ├── main/                  Electron 主进程：桌面 SQLite、IPC、导入器、导出/备份、自动备份
│   ├── preload/               预加载脚本，暴露 window.glitterfold 类型化 API
│   ├── mobile/                Capacitor 移动端 API 适配、SQLite 驱动与文件读写
│   └── renderer/              React + Tiptap 界面
│       ├── index.html         桌面端入口
│       ├── mobile.html        移动端入口
│       └── src/
│           ├── App.tsx        应用外壳与弹窗路由
│           ├── store.ts       Zustand 状态、自动保存与提示
│           ├── components/    侧栏、首页、文档视图、日记、导入/设置/合并弹窗等
│           ├── editor/        大纲编辑器（Tiptap 扩展、命令、剪贴板处理）
│           └── lib/           目录树、日记格式化、资源 URL 解析等工具
├── tests/                     单元测试（Vitest）与手工 E2E 脚本
├── android/                   Capacitor Android 工程
├── CHANGELOG.md               版本更新日志
├── capacitor.config.ts        Capacitor 配置（appId: com.glitterfold.app，webDir: dist/mobile）
├── electron.vite.config.ts    Electron 构建配置
└── vite.mobile.config.ts      移动端 Vite 构建配置
```

## 技术栈

| 领域 | 选型 |
| --- | --- |
| 桌面端 | Electron 45、electron-vite、electron-builder（NSIS） |
| 界面 | React 19、TypeScript、Zustand、lucide-react |
| 富文本 / 大纲 | Tiptap 3、ProseMirror、lowlight（代码高亮） |
| 视图 | simple-mind-map（思维导图）、marked（Markdown 预览） |
| 导入解析 | marked、fast-xml-parser、node-html-parser |
| 存储 | 桌面 `node:sqlite`；移动端 `@capacitor-community/sqlite`（schema v2） |
| 备份 / 压缩 | fflate（纯 JS zip） |
| 移动端 | Capacitor 9（Android）、`@capacitor/filesystem`、`@capacitor/share` |
| 测试 | Vitest（当前共 64 项单元测试） |

## 版本记录

当前版本 **v1.3.0**，完整更新记录见 [CHANGELOG.md](CHANGELOG.md)。

- **v1.3.0**：笔记合并；跨笔记复制粘贴保留完整格式
- **v1.2.0**：Android App 版；跨端核心层 `src/core`；手动备份互通
- **v1.1.0**：代码块语法高亮；Markdown 模式与双向转换
- **v1.0.0**：首个版本，大纲笔记 + 日记 + 幕布 / eDiary 导入

## 致谢

感谢 Electron、React、Tiptap / ProseMirror、Capacitor、simple-mind-map、lowlight、fflate、marked、lucide-react 等开源项目。

## 许可证

当前仓库尚未添加 `LICENSE` 文件，默认保留所有权利。
