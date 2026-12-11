# 源码地图

当前桌面入口为 `desktop/dsh_next/host/standalone-main.mjs`，承载 DSH Next 界面和 Somnus Python 后端。`launcher.py` 仍可启动本机服务；检测由原生工具调用受限检测网关，不依赖已退役的浏览器波形查看器。

## 桌面与界面

| 路径 | 职责 |
| --- | --- |
| `desktop/dsh_next/host/` | 原生进程、登录门禁、本机 API 桥、托盘、通知及更新 |
| `desktop/dsh_next/client/` | DSH UI 槽位、导航与原生工作台集成 |
| `page_design/frontend/src/` | 共享 React 组件、独立登录页及嵌入网页 UI |
| `plugins-ui/` | 默认插件：`somnus-home`（运营总览）、`somnus-feedback`（团队反馈）、`somnus-documents`（文档库），各包独立构建 |
| `plugins-ui/tools/` | 分析类页面包：`waveform-detector`、`sql-query`、`deep-analysis` |
| `page_design/dashboard.*`、`page_design/web/` | 服务器静态仪表盘兼容资源和生成网页 |

## Python 服务

| 路径 | 职责 |
| --- | --- |
| `server/app.py` | 本机 FastAPI 装配入口：健康检查、工作台、统计、SQL、专家检测、静态兼容路由 |
| `server/business_connection.py` | 业务服务器连接、成员与会话管理 |
| `server/desktop_login.py` | 桌面登录门禁中间件 |
| `server/team_feedback.py` | 团队反馈本机接口（条目、图片、状态、周报） |
| `server/expert_runs.py` | 专家检测任务注册表、进度、证据与报告 |
| `server/remote_data.py` | 本机 / 账号 / 网关三种数据源路由 |
| `ai_assistant/` | 会话内核桥：会话、模型、文档、插件、Skill、MCP、运行时任务（`asgi.py` 为路由装配点） |
| `agent_core/` | 工作台与统计聚合（`workbench`、`analytics`） |
| `data_gateway/` | 可选 Linux 账号、SQL、反馈及服务器 AI 服务 |
| `deep_analysis/` | 独立深度分析试验模块，独立配置与数据目录 |
| `dot_relay/` | 可选 Dot 中继实验 |
| `mcp_connectors/` | MCP 连接器、注册表与市场 |
| `plugins/loader.py` | 插件发现与装载 |
| `skills/` | 内置 Skill：`project-handoff`、`respiratory-waveform` |
| `launcher.py` | 命令行与本机服务启动入口 |

## 支撑与验证

| 路径 | 职责 |
| --- | --- |
| `tests/` | 跨模块回归测试与合成样本 |
| `tools/` | 源码检查、上游准备、本机资源重建、版本与发布工具 |
| `tools/build/` | 旧 Windows/macOS 平台打包脚本，非当前主构建路径 |
| `tools/diagnostics/` | 诊断与修复脚本，不参与正式构建 |
| `deploy/gateway-linux/` | 纳入版本控制的 Linux 部署模板和升级说明，不是个人数据目录 |
| `vendor/dsh-next/` | 固定上游子模块；Somnus 改动由 `desktop/dsh_next/source-*.mjs` 应用 |

## 构建边界

`page_design/frontend` 构建共享网页，不是完整 DSH 原生客户端。原生 UI 来自 `desktop/dsh_next/client`，插件也有独立构建。单独运行 Vite 不会更新全部插件或已安装 ASAR。

`tools/rebuild_next.py` 只做三件事：把 overlay 打进 ASAR、拷 host 资源、按 bundle-plan 部署已构建的插件产物。**它不编译前端（除非加 `--frontend`）、不编译插件、不重新冻结 Python 后端。** 改了 `server/`、`data_gateway/` 等 Python 代码时，正式应用里跑的仍是旧的后端可执行文件，需要重新冻结才生效。

先看 [README](README.md)、[源码检查 CI](.github/workflows/ci.yml)、[源码编译 CI](.github/workflows/source-build.yml)和[源码构建说明](docs/SOURCE_BUILD.md)。操作已安装应用前先阅读 `tools/rebuild_next.py` 的参数。

生成的 `app/`、`page_design/web/`、依赖和缓存被忽略。个人配置、证书、模型密钥、原始文档和 SQLite 数据库不得提交。正常 clone 使用标准 Git；独立元数据修复工具只适用于历史本地 checkout。

根目录 `build_electron.py` 是桌面主构建入口；独立旧平台打包脚本移至 `tools/build/`，可用诊断入口在 `tools/diagnostics/`。`requirements*.txt` 保留标准安装入口及原有包含关系。