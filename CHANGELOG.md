# 更新日志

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
