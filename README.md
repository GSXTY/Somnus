<p align="center"><img src="electron/brand/somnus.png" alt="Somnus" width="96" /></p>
<h1 align="center">Somnus</h1>
<p align="center"><strong>面向业务协作的 AI Agent 桌面工作台</strong></p>

Somnus 基于 DSH Next Desktop，结合 AI 会话、本地文档、只读业务查询、团队反馈与波形分析。模型服务、个人工作空间和可选的公司服务器分别配置，适用于销售、客服和分析人员的日常协作。

## 从源码开始

新同事先阅读本节。正常 GitHub clone 使用标准 Git，无需修复或迁移 Git 元数据。

环境：Windows、Python 3.13、Node 24.9 或更新版本。使用包配置固定的 pnpm 版本；源码检查 CI 使用 11.25.0，上游源码构建使用 11.28.5。

```powershell
git clone --recurse-submodules https://github.com/GSXTY/Somnus.git
cd Somnus
pnpm --dir page_design/frontend install --frozen-lockfile
python -m pip install -r requirements-test.txt
python -B tools/source_checks.py
```

源码检查包含 Python 语法、目录布局、上游约束、重点回归及两层 UI 类型检查，不会构建或安装应用。额外 Python 集成测试需对应的 `requirements-*.txt`；不要为开发检查连接生产数据库。

```powershell
# 仅构建共享网页资源，不替换已安装应用。
pnpm --dir page_design/frontend build
```

完整桌面构建见[源码构建](docs/SOURCE_BUILD.md)、[构建与发布](docs/BUILD_AND_RELEASE.md)、[内测安装包](docs/RELEASING_BETA.md)。[源码编译工作流](.github/workflows/source-build.yml)提供干净 CI 环境的实际步骤。生成安装包与公开发布是独立操作。

## 下载与使用

公开 Windows x64 安装包见 [Somnus 官方 Releases](https://github.com/GSXTY/Somnus-Releases/releases)。当前记录的公开版本为 [v0.3.0-beta.9](https://github.com/GSXTY/Somnus-Releases/releases/tag/v0.3.0-beta.9)，对应[安装包](https://github.com/GSXTY/Somnus-Releases/releases/download/v0.3.0-beta.9/Somnus-Setup-0.3.0-beta.9-windows-x64.exe)。安装前核对发行说明和 SHA-256。

源码版本可能领先公开安装包；新功能不代表旧安装包已经包含。内测更新从固定官方仓库下载，校验哈希后由用户确认安装；未签名安装包保留 Windows 正常安全提示。

账号和共享服务由管理员提供。个人模型设置与服务器数据接入独立。不要提交生产凭据、个人配置、原始聊天记录或文档。

## 主要功能

- **运营总览**：展示授权业务数据的聚合统计。
- **反馈总览与反馈列表**：共享问题摘要，管理处理状态和周报；原始记录和图片按权限访问。
- **AI 会话**：使用配置的模型与 Agent 工具处理工作任务。
- **文档**：管理本地和共享文档，提供本地预览。
- **分析工具**：只读 SQL、波形与事件分析；可选服务需单独配置。

## 目录入口

| 区域 | 源码位置 |
| --- | --- |
| 当前 Electron 入口与原生 API | `desktop/dsh_next/host/` |
| DSH 原生工作台 UI 集成 | `desktop/dsh_next/client/` |
| 登录、账号、反馈等共享 React UI | `page_design/frontend/src/` |
| 默认插件及独立 UI 构建 | `plugins-ui/` |
| 本机 Python 后端与登录门禁 | `server/`、`ai_assistant/`、`agent_core/` |
| 可选 Linux 共享服务网关 | `data_gateway/` |
| 当前波形与检测工具 | `plugins-ui/tools/waveform-detector/`、`server/expert_runs.py` |
| 固定上游源码 | `vendor/dsh-next/`（Git 子模块，保留其许可） |

`app/`、生成网页、缓存、用户配置、数据库和安装包是本机构建或运行产物，不应提交。`deploy/gateway-linux/` 有意保留部署模板和升级说明；生成安装包和私密配置仍被忽略。

非 Electron 的旧 Windows/macOS 构建脚本位于 `tools/build/`，正常桌面构建仍从根目录 `build_electron.py` 开始。诊断启动工具位于 `tools/diagnostics/`。

继续阅读[源码地图](SOURCE_MAP.md)、[文档索引](docs/README.md)和[协作流程](CONTRIBUTING.md)。保留上游与第三方许可，通过分支和 PR 协作，不直接替换同事的已安装应用。
