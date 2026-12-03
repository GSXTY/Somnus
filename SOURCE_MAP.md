# 源码地图

当前桌面入口为 `desktop/dsh_next/host/standalone-main.mjs`，承载 DSH Next 和 Somnus Python 后端。`launcher.py` 仍可启动本机服务；当前检测由原生工具调用受限检测网关，不依赖已退役的浏览器波形查看器。

| 路径 | 职责 |
| --- | --- |
| `desktop/dsh_next/host/` | 原生进程、登录门禁、本机 API 桥、托盘及更新 |
| `desktop/dsh_next/client/` | DSH UI 槽位、导航与原生工作台集成 |
| `page_design/frontend/src/` | 共享 React 组件、独立登录页及嵌入网页 UI |
| `plugins-ui/` | 运营总览、团队反馈、文档及分析等默认插件，各包独立构建 |
| `server/` | 本机 API、账号连接、SQL 路由与桌面登录 |
| `ai_assistant/`、`agent_core/` | 会话、工具与聚合分析 |
| `data_gateway/` | 可选 Linux 账号、SQL、反馈及服务器 AI 服务 |
| `plugins-ui/tools/waveform-detector/`、`server/expert_runs.py` | 当前波形 UI、受限检测网关与专家检测任务 |
| `page_design/dashboard.*` | 当前服务器仍使用的静态仪表盘兼容资源 |
| `electron/` | 共用 Electron 工具、品牌资源、打包及旧 ACP 兼容逻辑 |
| `vendor/dsh-next/` | 固定上游子模块；Somnus 改动由 `desktop/dsh_next/source-*.mjs` 应用 |
| `plugins/`、`skills/`、`mcp_connectors/` | 工具与技能集成 |
| `tests/` 及各包本地测试 | 回归测试及必要合成样本 |
| `tools/` | 源码检查、构建、部署升级与有界验收工具 |
| `deploy/gateway-linux/` | 纳入版本控制的 Linux 部署模板和升级说明，不是个人数据目录 |

## 构建边界

`page_design/frontend` 构建共享网页，不是完整 DSH 原生客户端。原生 UI 来自 `desktop/dsh_next/client`，插件也有独立构建。单独运行 Vite 不会更新全部插件或已安装 ASAR。

先看 [README](README.md)、[源码检查 CI](.github/workflows/ci.yml)、[源码编译 CI](.github/workflows/source-build.yml)和[源码构建说明](docs/SOURCE_BUILD.md)。`tools/rebuild_next.py` 是本机资源更新工具，操作已安装应用前先阅读参数。

生成的 `app/`、`page_design/web/`、依赖和缓存被忽略。个人配置、证书、模型密钥、原始文档和 SQLite 数据库不得提交。正常 clone 使用标准 Git；独立元数据修复工具只适用于历史本地 checkout。

根目录 `build_electron.py` 是桌面主构建入口；独立旧 Windows/macOS 平台打包脚本移至 `tools/build/`，可用诊断入口在 `tools/diagnostics/`。`requirements*.txt` 保留标准安装入口及原有包含关系。
