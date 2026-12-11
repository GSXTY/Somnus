# 功能地图

这张表把"用户看到的功能"接到"代码在哪"和"文档在哪"，用来判断改动影响面，也用来发现文档缺口。接口数量按 2026-12-11 的路由装饰器统计，会随代码变化。

| 功能 | 主要代码 | 接口 | 文档 | 关键限制 |
| --- | --- | --- | --- | --- |
| 登录与账号门禁 | `server/desktop_login.py`、`server/business_connection.py` | 桌面登录 3 个，业务连接 13 个 | [USER_GUIDE](../USER_GUIDE.md)、[DEFAULT_BUSINESS_SERVER](DEFAULT_BUSINESS_SERVER.md) | 证书错误不能靠关闭校验绕过；密码与令牌不入源码 |
| 成员与会话管理 | `server/business_connection.py` | `/account/members` | [USER_GUIDE](../USER_GUIDE.md) | 管理操作仅管理员；重置密码、禁用会使会话失效 |
| AI 会话与工作区 | `ai_assistant/`（`asgi.py` 装配） | 116 个，`/conversations` 占 39 个 | [NATIVE_SESSION_CONTINUITY](NATIVE_SESSION_CONTINUITY.md)、[NATIVE_FORK_PAGINATION](NATIVE_FORK_PAGINATION.md)、[CHILD_CONVERSATION_LINKS](CHILD_CONVERSATION_LINKS.md) | 批准与确认在原会话处理，系统提醒不能代替批准 |
| Agent 模式与 ACP 接入 | `ai_assistant/`、`desktop/dsh_next/host/` | `/dsh-next-runtime`（8）、`/company-runtime`（7）、`/native-forks`（3） | [DSH_AGENT_MODES](DSH_AGENT_MODES.md)、[ACP_AGENT_SWITCH_PLAN](ACP_AGENT_SWITCH_PLAN.md) | 上游能力以固定子模块版本为准，不随上游自动升级 |
| 插件、Skill 与 MCP | `plugins/loader.py`、`skills/`、`mcp_connectors/` | `/plugins`（15）、`/skills`（4） | [MCP_CONNECTORS](MCP_CONNECTORS.md)、[SOMNUS_PROVIDER_PLUGIN_COMPATIBILITY](SOMNUS_PROVIDER_PLUGIN_COMPATIBILITY.md) | 插件产物需各自构建，`rebuild` 只负责部署 |
| 运营总览与工作台 | `agent_core/workbench.py`、`agent_core/analytics.py` | `/api/workbench`、`/api/workbench/users/{id}`、`/api/dashboard` | [WORKBENCH_RUNBOOK](WORKBENCH_RUNBOOK.md)、[USER_ANALYTICS_CONTRACT](USER_ANALYTICS_CONTRACT.md) | 依赖授权数据；未连接、无权限、未知值三种状态分别展示，不回退本机库 |
| 只读 SQL 与 Text-to-SQL | `server/app.py`、`server/remote_data.py`、`data_gateway/sql_policy.py` | `/api/sql/schema`、`/query`、`/ask`、`/propose` | [SQL_SEMANTICS](SQL_SEMANTICS.md)、[DATA_GATEWAY](DATA_GATEWAY.md) | 只读语句、表白名单、返回行数限制；网关部署版本决定最终策略 |
| 团队反馈 | `server/team_feedback.py`、`plugins-ui/somnus-feedback` | 38 个（条目、图片、状态、周报） | [FEEDBACK_LIFECYCLE_V1](FEEDBACK_LIFECYCLE_V1.md)、[MANUAL_FEEDBACK_WORKFLOW_V1](MANUAL_FEEDBACK_WORKFLOW_V1.md) | 公开摘要共享，原始记录与图片仅提交者或管理员可见；负责人身份不自动获得原文 |
| App 反馈处理 | `data_gateway/app_feedback_*`、`data_gateway/feedback_routes.py` | 网关侧 23 + 流水线 14 个 | [APP_FEEDBACK_SERVER_V1](APP_FEEDBACK_SERVER_V1.md)、[APP_FEEDBACK_HANDLING_V1](APP_FEEDBACK_HANDLING_V1.md) | AI 整理需主动发送并确认，草稿不自动提交 |
| 反馈 AI 与周报 | `data_gateway/feedback_ai.py`、`weekly_analysis.py` | `/feedback/ai/*`（3） | [FEEDBACK_AI](FEEDBACK_AI.md)、[WEEKLY_FEEDBACK_AI](WEEKLY_FEEDBACK_AI.md) | 服务器侧配置与密钥独立，不回落客户端设置 |
| 文档库 | `ai_assistant/`、`plugins-ui/somnus-documents` | `/documents`（6） | [USER_GUIDE](../USER_GUIDE.md) | 预览在本机处理，不因预览扩大权限 |
| 专家检测与波形 | `server/expert_runs.py`、`plugins-ui/tools/waveform-detector` | `/api/expert/runs` 及其 `events`、`analysis`、`report` | [DETECTOR_V31_INTEGRATION](DETECTOR_V31_INTEGRATION.md)、[DEVICE_EVENT_CRITERIA](DEVICE_EVENT_CRITERIA.md) | 单 Uvicorn worker；输出是工程候选与复核证据，不是临床诊断或临床 AHI |
| 深度分析（试验） | `deep_analysis/` | `/api/deep-analysis/*` | [DEEPANALYZE_COLAB](DEEPANALYZE_COLAB.md) | 独立配置与数据目录；模型或 Docker 缺失时状态明确为不可执行，不自动安装 |
| 内测更新 | `desktop/dsh_next/host/internal-beta-updater.mjs` | — | [BUILD_AND_RELEASE](BUILD_AND_RELEASE.md)、[RELEASING_BETA](RELEASING_BETA.md) | 只访问固定官方仓库；下载与安装分别确认，按哈希校验 |

## 文档缺口

以下能力在代码里已经存在，但没有独立文档，目前只在 [USER_GUIDE](../USER_GUIDE.md) 或本文里一句话带过：

- 配置中心的模型提供方、插件设置与通知开关
- 会话执行过程的展开与失败原因展示
- 项目工作区与项目文件夹授权（`/project-folder-grants`）
- 外部文件与外部引用（`/external-files`）

补文档的优先级按"改坏之后影响谁"排序：配置中心排第一，因为它同时影响模型、插件和通知三条链路。