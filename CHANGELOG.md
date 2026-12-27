# 更新日志

## v1.3.0 (2026-12-27)

### 新增

- **笔记合并**：支持选择两篇或更多笔记，按顺序合并成一份新笔记 C；每篇原笔记标题作为分组节点，层级、加粗/斜体/下划线/删除线/行内代码/链接/文字颜色/高亮、待办状态、节点备注、代码块语言、图片与表格全部完整保留；标签取并集，默认保存到首篇笔记所在文件夹，可选合并后将原笔记移入回收站
- 合并入口：侧栏「我的文档」工具按钮、折叠侧栏图标、首页「最近」区「合并笔记」按钮；弹窗内可勾选笔记、调整合并顺序、编辑新笔记标题
- 桌面端与移动端均已接入 `workspace.mergeDocuments` 接口与跨端核心合并逻辑

### 修复

- 修复从笔记 A 全选复制全部内容粘贴到笔记 B 时丢失原格式的问题：大纲编辑器复制时在剪贴板携带完整 ProseMirror 结构（自定义 MIME + HTML 内嵌数据），粘贴时恢复全部节点属性与行内样式，并自动刷新节点 ID、展开折叠节点；支持整篇复制、行内部分选区、剪切与 HTML 回退路径，纯文本 / Markdown 粘贴行为保持不变

### 测试与构建

- 新增合并与剪贴板核心测试（格式保留、节点 ID 唯一、标签并集、回收站源笔记、无效参数校验），共 64 项测试全部通过
- 版本号升级至 1.3.0，Android versionCode 3、versionName `1.3.0`
- Windows 安装包：`release/GlitterFold-Setup-1.3.0.exe`
- 调试版 APK：`release/GlitterFold-Android-1.3.0-debug.apk`（debug 签名，可直接安装体验；正式发布前需配置自己的签名 keystore 后执行 `cd android && gradlew assembleRelease`）

## v1.2.0 (2026-12-27)

### 新增

- **Android App 版**：用 Capacitor 9 封装现有 React + Tiptap 界面，数据以原生 SQLite 与文件保存在手机应用私有目录，仍然完全离线、仅本机存储
- 移动端界面适配：顶栏 + 抽屉式侧栏；大纲编辑吸底操作条（提升、缩进、新节点、待办、备注、插图片、删除）；备注面板改为底部抽屉；Markdown 模式改为「编辑 / 预览」单栏切换；大纲节点控件（圆点、待办勾选、备注角标）改为行内布局
- 移动端数据互通（手动备份，无后端）：
  - 导出：完整备份 zip 与单文档 md / opml / json 通过系统分享面板保存或发送（Markdown 含本地图片时自动打包为 zip）
  - 导入：系统文件选择器选择备份 zip 恢复，或直接导入 Markdown / OPML 文件
- 移动端系统返回键处理：优先关闭弹窗/抽屉，再次返回回到首页，首页返回退出应用
- 切后台 / 锁屏 / 页面隐藏前自动保存当前文档

### 变更

- 数据层重构为跨端核心层 `src/core`：SQL 驱动抽象（桌面 `node:sqlite`，移动端 `@capacitor-community/sqlite`）、`WorkspaceRepo`、资源服务、文档导出与备份核心；桌面端 IPC 与 `GlitterFoldApi` 接口保持不变
- 备份 zip 读写由 adm-zip 换成纯 JS 的 fflate，保持 `glitterfold-backup` v2 的 manifest、表结构与 `assets/<sha256>.<ext>` 路径完全不变，新旧备份双向兼容
- Markdown / OPML 解析（`richTextParsers`、文档解析）与 Markdown↔大纲转换移到 `src/core`，移动端与桌面端共用

### 数据迁移方式

- 电脑 → 手机：电脑端「备份与设置 → 导出完整备份」得到 `拾光折备份-日期.zip`，传到手机后在 App「导入与备份 → 从备份恢复」选择该文件
- 手机 → 电脑：App「备份与设置 → 备份到文件」分享或保存 zip，在电脑端「从备份恢复」
- 单文档：两端都支持导出 / 导入 Markdown、OPML、JSON

### 测试与构建

- 新增核心层备份兼容测试：新 zip 可被旧版 AdmZip 读取，旧版 AdmZip 生成的备份可被新代码读取并恢复；共 59 项测试全部通过
- 新增移动端脚本：`npm run mobile:build`（Vite 构建到 `dist/mobile`）、`npm run mobile:sync`（构建并同步 Capacitor Android 工程）、`npm run mobile:apk`（同步并构建 debug APK）
- Android 工程位于 `android/`，应用名「拾光折」、applicationId `com.glitterfold.app`、versionName `1.2.0`，图标与启动页由 `build/icon.png` 生成
- 调试版 APK：`release/GlitterFold-Android-1.2.0-debug.apk`（约 14.8 MB，debug 签名，可直接安装体验；正式发布前需配置自己的签名 keystore 后执行 `cd android && gradlew assembleRelease`）
- 已在 Android 模拟器完成冒烟验证：首次建库、新建文档与编辑、移动端操作条（新节点/缩进/待办）、后台强杀后数据保留、抽屉与设置、备份导出分享、桌面风格备份（含图片与日记）通过文件选择器恢复、Markdown 编辑/预览、思维导图

## v1.1.0 (2026-12-26)

### 新增

- 代码块增强：语法高亮（lowlight / highlight.js 常用语言，深色代码主题）、工具栏语言选择、复制代码、自动换行开关
- Markdown 模式：文档新增「大纲 / 思维导图 / Markdown」三视图；Markdown 分栏编辑（左侧源码 + 右侧实时预览），修改自动同步回大纲并保存，支持复制 Markdown
- Markdown 快捷输入：输入 ```` ```lang ```` + Enter 转为代码块（自动识别 js/ts/py 等别名）、`> ` + 空格转为引用；行内 `**粗体**`、`*斜体*`、`` `代码` ``、`~~删除线~~` 快捷输入
- 粘贴多行 Markdown 自动解析为大纲节点（标题、列表、任务、引用、代码块、表格等）
- Markdown 与大纲双向转换：保留待办、引用、代码块语言、表格、图片（本地资源 `asset://local/` 与外链）、链接与节点备注（`> [!NOTE]`）

### 变更

- 代码块由基础 CodeBlock 升级为 CodeBlockLowlight
- 版本号升级至 1.1.0

## v1.0.0 (2026-12-26)

首个版本：**拾光折（Glitter Fold）** —— 基于幕布与 eDiary 的本地大纲笔记与日记应用。

### 新增

- 日记能力：按日期写日记、时光轴、月历、标签、日记分组、历史上的今天
- eDiary 导入：
  - 直连 `.edf`（eDiary 4.4.4+ 内置 MCP，只读操作，不改动日记本）：按条目导入日记与文档，保留日期、标签、分组和文档目录；支持去重跳过与副本模式
  - 导出文件导入：Markdown / HTML / TXT / RTF（支持选择文件夹保留目录层级，文件名或标题中的日期识别为日记，相对路径图片本地化，RTF 降级为纯文本并提示）
- 统一导入中心：幕布 / eDiary 双标签页
- 保留幕布导入（账号读取与 OPML / Markdown 导出文件）、大纲编辑、思维导图、搜索、回收站、备份与恢复

### 变更

- 应用更名为「拾光折 (Glitter Fold)」，appId `com.glitterfold.app`，数据目录 `%APPDATA%\GlitterFold`
- 单文档 JSON 导出格式 `glitterfold-document`（v2），完整备份格式 `glitterfold-backup`（v2）
- 数据库 schema v2：新增文档类型（笔记/日记）、日记日期、日记分组、标签与 eDiary 去重键；备份恢复增加格式与引用校验，并清理旧导入任务
- 更新应用图标（折角纸页 + 微光星芒）

### 测试与规范

- 新增单元测试：日记数据模型与备份、日记工具函数、eDiary 导出解析与目录导入、eDiary 内容转换、MCP 客户端；共 55 项测试
- 补全 `.gitignore`：忽略构建产物、测试临时目录/截图/日志、临时调试脚本与 `.edf` 个人数据

### 安装包

- Windows x64 NSIS 安装包：`release/GlitterFold-Setup-1.0.0.exe`（约 131 MB，未配置代码签名；安装包未纳入版本库）
- SHA-256：`22fcb03b56b24d7effe27b01df84e1b9c24080d361149b1e1691bc1c049b89d1`
