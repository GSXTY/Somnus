# 项目协作约定

本约定适用于主 agent 及所有功能子 agent。用户后续明确指令优先。

## 职责与实现边界

- **主 agent** 只负责需求澄清、方案和接口约定、任务分派、跨模块协调与验收，不直接编写业务、页面或算法实现。可只读审查源码、运行验收测试、报告问题；需要修改时退回对应功能 agent。
- **页面 agent** 负责 `page_design/` 的页面设计、React 实现、导航、响应式布局、前端资源构建与页面测试；必要的检测页纯导航修改先与检测 agent 协调。
- **事件检测 agent** 负责 `ai_assistant/detection_mcp.py`、`plugins-ui/tools/waveform-detector/` 和现行专家检测运行的接口、CSV/波形、工程候选证据及对应测试；旧 `event_detection/` 与 `server_detection/` 已退役，不重新引入旧接口。
- **新功能** 由主 agent 分派给对应功能 agent，在独立目录维护。共享文件和跨模块改动先确定责任方及接口；不得因文件在根目录便默认由主 agent 实现。
- 子 agent 开始实现前读取本文件，遵守自身任务的文件所有权，避免覆盖他人尚未提交的修改。以上是开发协作职责，不表示产品内存在独立聊天窗口或已运行的多模型系统。

## 集成与验收

- 当前产品入口是 `desktop/dsh_next/host/` 的 Electron 原生工作台；默认 UI 插件在 `plugins-ui/`，登录与共享 React 页面在 `page_design/frontend/`。`launcher.py` 是本机 Python 服务开发入口，不替代桌面门禁；旧 `/events` 已退役。
- 页面入口使用同源相对地址；不得以写死的研究、预览端口或另一独立产品代替功能集成。工具结果在当前原生工作台内导航，不能重建旧检测页面。
- 工作台合成演示用户不得自动绑定真实 CSV，真实记录须明确选择并验证归属。
- 功能 agent 完成实现和必要测试，提供可复现路径及证据，由主 agent 验收。主 agent 报告问题后由责任功能 agent 修复。

## Windows 本机交付

- Windows 本机统一更新本项目的 `app/Somnus.exe` 所在可运行目录；`启动 SomnusNext.cmd` 指向该入口。
- 仅当用户明确要求给同事安装包或分发文件时，才生成安装程序、分发压缩包及其校验文件。

## 数据与历史证据

保留用户数据、原始 CSV/EDF、标记、历史批次和原始算法证据；不因页面或算法升级删除、覆盖或重写历史结果。数据来源、未知状态、工程候选与人工复核边界须清楚表达。

详细架构及能力现状见 `docs/AGENT_PLATFORM_PLAN.md`。


## 开发目录与外置产物

- 完整源码仍在本目录，按 `SOURCE_MAP.md` 分工修改；不是只读副本。
- 开发构建、临时目录、依赖缓存和备份使用 `storage_paths.py` / `desktop/storage-paths.mjs`，默认写入同级 `SomnusNext-Storage`，不要重建根 `build`、`.tmp`、`.local-backups` 等重目录。
- 使用标准 Git 工作流；`.git` 可能是目录或有效 gitfile，不得当作缓存删除。新 clone 无需执行任何旧机器元数据修复。
- 旧 `dist/electron/win-unpacked` 入口不再作为本项目交付位置；当前唯一可运行目录是 `app`。源码检索不要递归跟随目录 junction。`node_modules`、`.venv` 与用户 `data` 保留，检索时避开依赖与数据。
- Python 验证优先设置 `PYTHONDONTWRITEBYTECODE=1` 或将 `PYTHONPYCACHEPREFIX` 指向外置 `cache/python`，减少源码目录重新生成字节码缓存。


## 强制开发流程（2026-11-21 起）

- 新功能、修复、重构及文档都从最新 main 新建任务分支，遵循 `CONTRIBUTING.md`。
- 修改前确认当前分支和已有修改；禁止直接向 main 提交或推送，禁止擅自覆盖他人修改或强推。
- 完成必要测试、检查暂存差异后提交并推送分支，创建目标为 main 的 PR，记录验证和剩余限制。
- 由项目负责人审查并合并；除非负责人明确另行授权，不自动合并 PR。
- PR 合并不等于打包。只有明确要求时才重建本机程序、生成安装包、创建 tag 或发布 Release。
- 本次整理不打包、不更新 `app`，不引入待讨论的数据分析新功能。
- 不提交 API Key、密码、本地配置、真实用户数据、检测输出、截图中的敏感内容或构建二进制。
- GitHub 服务器端强制规则需管理员启用；不能把流程文档描述为已生效的分支保护。
