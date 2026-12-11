<p align="center"><img src="electron/brand/somnus.png" alt="Somnus" width="96" /></p>
<h1 align="center">Somnus</h1>
<p align="center"><strong>面向业务协作的 AI Agent 桌面工作台</strong></p>

Somnus 基于 DSH Next Desktop，把 AI 会话、项目工作区、本地文档、只读业务查询、团队反馈与呼吸波形复核放在同一个桌面程序里。模型服务、个人工作空间和公司业务服务器分别配置，供销售、客服、分析和管理人员日常协作使用。

当前源码版本 `0.3.0-beta.10`；线上最新内部测试包是 [v0.3.0-beta.11](https://github.com/GSXTY/Somnus-Releases/releases/tag/v0.3.0-beta.11)（2026-12-09）。源码通常领先于安装包，安装包的实际内容以发布页说明为准。

## 产品构成

Somnus 不是一个单体程序，而是三层结构，理解这一点再看代码会顺很多。

**桌面外壳**：`app/Somnus.exe`，Electron 运行时，负责窗口、托盘、系统通知、自动更新和本机 API 桥。

**Agent 工作台**：DSH Next 提供的原生界面与会话内核，固定为 Git 子模块 `vendor/dsh-next`；Somnus 的改动以 overlay 形式叠加，不直接改上游源码。

**Python 服务与业务能力**：本机 FastAPI（`server/`、`ai_assistant/`、`agent_core/`）提供会话、数据查询、专家检测和账号门禁；`data_gateway/` 是部署在 Linux 共享服务器上的可选网关，负责账号、SQL 策略、反馈与服务器侧 AI。

功能与代码的对应关系见 [功能地图](docs/FEATURE_MAP.md)。

## 从源码开始

新同事先读本节。正常 GitHub clone 使用标准 Git，无需修复或迁移 Git 元数据。

环境：Windows、Python 3.13、Node 24.9 或更新版本。pnpm 版本由包配置固定为 11.25.0（`electron/package.json`），上游源码构建另需 11.28.5；版本不符时构建脚本会直接拒绝。

```powershell
git clone --recurse-submodules https://github.com/GSXTY/Somnus.git
cd Somnus
pnpm --dir page_design/frontend install --frozen-lockfile
python -m pip install -r requirements-test.txt
python -B tools/source_checks.py
```

源码检查包含 Python 语法、目录布局、上游约束、版本双源一致性、重点回归及 UI 类型检查，不会构建或安装应用。规模：约 314 个 Python 测试文件、384 个 Node 测试文件，全量跑一遍需要数分钟。额外集成测试需对应的 `requirements-*.txt`；不要为开发检查连接生产数据库。

```powershell
# 仅构建共享网页资源，不替换已安装应用。
pnpm --dir page_design/frontend build
```

完整桌面构建见[源码构建](docs/SOURCE_BUILD.md)、[构建与发布](docs/BUILD_AND_RELEASE.md)、[内测安装包](docs/RELEASING_BETA.md)。[源码编译工作流](.github/workflows/source-build.yml)提供干净 CI 环境的实际步骤。生成安装包与公开发布是独立操作。

`app/`、`desktop/dsh_next/upstream/app.asar` 都在 `.gitignore` 里，新 clone 不包含它们。需要在本机运行或重新打包时，按[源码构建](docs/SOURCE_BUILD.md)补齐这两项基线。

## 下载与使用

公开 Windows x64 安装包见 [Somnus 官方 Releases](https://github.com/GSXTY/Somnus-Releases/releases)。当前最新为 [v0.3.0-beta.11](https://github.com/GSXTY/Somnus-Releases/releases/download/v0.3.0-beta.11/Somnus-Setup-0.3.0-beta.11-windows-x64.exe)，安装前核对发行说明和 SHA-256。

内测更新从固定官方仓库下载，校验哈希后由用户确认安装；未签名安装包保留 Windows 正常安全提示。账号和共享服务由管理员提供，个人模型设置与服务器数据接入独立。不要提交生产凭据、个人配置、原始聊天记录或文档。

## 主要功能

- **AI 会话与项目工作区**：多模型、多 Agent、ACP 接入、Skill、插件与 MCP 管理；支持子会话分叉、委派审阅和执行过程展示。接口集中在 `ai_assistant/`。
- **运营总览与工作台**：展示账号授权范围内的业务聚合数据（`/api/workbench`、`/api/dashboard`）。
- **团队反馈与 App 反馈**：公开标题摘要共享，原始记录与图片按权限访问；App 反馈另有分类、AI 整理草稿和处理流程，服务器侧由 `data_gateway/app_feedback_pipeline` 承接。
- **文档库**：本地与共享文档管理，Word/PDF 预览在本机处理，不因预览扩大权限。
- **分析工具**：只读 SQL 与 Text-to-SQL（`/api/sql/*`）、独立 Deep Analysis 试用（`/api/deep-analysis/*`）、呼吸波形与专家检测（`/api/expert/runs`）。
- **账号与连接**：本机登录门禁、业务服务器连接、成员管理与会话撤销（`server/business_connection.py`、`server/desktop_login.py`）。

检测输出属于工程候选与复核证据，不是临床诊断或临床 AHI。

## 目录入口

| 区域 | 源码位置 |
| --- | --- |
| 当前 Electron 入口与原生 API | `desktop/dsh_next/host/` |
| DSH 原生工作台 UI 集成 | `desktop/dsh_next/client/` |
| 登录、账号、反馈等共享 React UI | `page_design/frontend/src/` |
| 默认插件及独立 UI 构建 | `plugins-ui/`（`somnus-home`、`somnus-feedback`、`somnus-documents`、`tools/`） |
| 本机 API 入口与账号门禁 | `server/` |
| AI 会话、文档、模型与 MCP 桥 | `ai_assistant/` |
| 工作台与统计聚合 | `agent_core/` |
| 可选 Linux 共享服务网关 | `data_gateway/` |
| 深度分析试验模块 | `deep_analysis/` |
| MCP 连接器与市场 | `mcp_connectors/` |
| 内置 Skill | `skills/`（`project-handoff`、`respiratory-waveform`） |
| 当前波形与检测工具 | `plugins-ui/tools/waveform-detector/`、`server/expert_runs.py` |
| 固定上游源码 | `vendor/dsh-next/`（Git 子模块，保留其许可） |
| 测试与验收 | `tests/` 及各包本地测试 |
| 源码检查、构建与诊断 | `tools/`（`tools/build/`、`tools/diagnostics/`） |

`app/`、生成网页、缓存、用户配置、数据库和安装包是本机构建或运行产物，不应提交。`deploy/gateway-linux/` 有意保留部署模板和升级说明；生成安装包和私密配置仍被忽略。

非 Electron 的旧 Windows/macOS 构建脚本位于 `tools/build/`，正常桌面构建仍从根目录 `build_electron.py` 开始。诊断启动工具位于 `tools/diagnostics/`。

继续阅读[源码地图](SOURCE_MAP.md)、[文档索引](docs/README.md)、[使用指南](USER_GUIDE.md)和[协作流程](CONTRIBUTING.md)。保留上游与第三方许可，通过分支和 PR 协作，不直接替换同事的已安装应用。