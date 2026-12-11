# 文档索引

先阅读[项目说明](../README.md)、[源码地图](../SOURCE_MAP.md)、[使用指南](../USER_GUIDE.md)、[功能地图](FEATURE_MAP.md)和[协作流程](../CONTRIBUTING.md)。源码与已发布安装包的状态分开记录，不能将源码测试当作实际安装或生产部署验收。

标记 **✔** 的文档在 2026-12-11 的文档同步中逐项核对过代码；其余文档本轮只做了链接与归类整理，内容尚未逐条比对。

## 架构与运行

| 文档 | 内容 |
| --- | --- |
| [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md) ✔ | 源码、构建产物、安装程序、个人数据四类边界的定义 |
| [PLATFORM_RUNTIME.md](PLATFORM_RUNTIME.md) | 桌面宿主、原生运行时与进程边界 |
| [FASTAPI_SERVER.md](FASTAPI_SERVER.md) | 本机 FastAPI 服务、应用工厂、会话隔离与检测任务 |
| [AGENT_PLATFORM_PLAN.md](AGENT_PLATFORM_PLAN.md) | Agent 平台的能力现状与边界 |
| [DSH_AGENT_MODES.md](DSH_AGENT_MODES.md) | DSH 原生 Agent 模式 |
| [SOMNUS_PROVIDER_PLUGIN_COMPATIBILITY.md](SOMNUS_PROVIDER_PLUGIN_COMPATIBILITY.md) | 模型提供方与插件兼容矩阵 |
| [MCP_CONNECTORS.md](MCP_CONNECTORS.md) | MCP 连接器与市场 |
| [DB_INVENTORY.md](DB_INVENTORY.md) | 数据库清单与归属 |

## 会话与 Agent

| 文档 | 内容 |
| --- | --- |
| [NATIVE_SESSION_CONTINUITY.md](NATIVE_SESSION_CONTINUITY.md) | 原生会话续接 |
| [NATIVE_FORK_PAGINATION.md](NATIVE_FORK_PAGINATION.md) | 子会话分叉与分页 |
| [CHILD_CONVERSATION_LINKS.md](CHILD_CONVERSATION_LINKS.md) | 子会话关联 |
| [ACP_AGENT_SWITCH_PLAN.md](ACP_AGENT_SWITCH_PLAN.md) | ACP Agent 切换 |
| [DOT_RELAY.md](DOT_RELAY.md) | 可选 Dot 中继实验 |

## 数据与查询

| 文档 | 内容 |
| --- | --- |
| [DATA_GATEWAY.md](DATA_GATEWAY.md) | 网关配置、权限与只读 SQL 策略 |
| [SQL_SEMANTICS.md](SQL_SEMANTICS.md)、[示例](SQL_SEMANTICS.example.md) | SQL 语义与查询约定 |
| [USER_ANALYTICS_CONTRACT.md](USER_ANALYTICS_CONTRACT.md) | 用户分析统计口径 |
| [DEFAULT_BUSINESS_SERVER.md](DEFAULT_BUSINESS_SERVER.md) | 默认业务服务器连接 |

## 反馈与运营

| 文档 | 内容 |
| --- | --- |
| [FEEDBACK_LIFECYCLE_V1.md](FEEDBACK_LIFECYCLE_V1.md) | 反馈生命周期 |
| [MANUAL_FEEDBACK_WORKFLOW_V1.md](MANUAL_FEEDBACK_WORKFLOW_V1.md)、[删除](MANUAL_FEEDBACK_DELETION_V1.md) | 人工反馈工作流与删除 |
| [DIRECT_FEEDBACK_WORKFLOW_V1.md](DIRECT_FEEDBACK_WORKFLOW_V1.md) | 直连反馈工作流 |
| [STRUCTURED_MANUAL_FEEDBACK.md](STRUCTURED_MANUAL_FEEDBACK.md) | 结构化人工反馈 |
| [EFFECTIVE_RETRACTION_V1.md](EFFECTIVE_RETRACTION_V1.md) | 反馈撤回规则 |
| [FEEDBACK_USER_CONTEXT.md](FEEDBACK_USER_CONTEXT.md) | 反馈中的用户上下文 |
| [FEEDBACK_MODULE_REVIEW.md](FEEDBACK_MODULE_REVIEW.md) | 反馈模块评审 |
| [FEEDBACK_RETURN_QUEUE_TEST_V1.md](FEEDBACK_RETURN_QUEUE_TEST_V1.md) | 退回队列测试 |
| [APP_FEEDBACK_SERVER_V1.md](APP_FEEDBACK_SERVER_V1.md) | App 反馈服务器侧 |
| [APP_FEEDBACK_HANDLING_V1.md](APP_FEEDBACK_HANDLING_V1.md) | App 反馈处理流程 |
| [APP_FEEDBACK_PRESENTATION.md](APP_FEEDBACK_PRESENTATION.md) | App 反馈展示 |
| [APP_FEEDBACK_CHINESE_DISPLAY.md](APP_FEEDBACK_CHINESE_DISPLAY.md) | App 反馈中文显示 |
| [FEEDBACK_AI.md](FEEDBACK_AI.md)、[快速开始](FEEDBACK_AI_QUICKSTART.md) | 服务器反馈 AI |
| [WEEKLY_FEEDBACK_AI.md](WEEKLY_FEEDBACK_AI.md)、[快速开始](WEEKLY_FEEDBACK_AI_QUICKSTART.md) | 服务器 AI 周报 |
| [WORKBENCH_RUNBOOK.md](WORKBENCH_RUNBOOK.md) | 工作台运行手册 |

## 检测与分析

| 文档 | 内容 |
| --- | --- |
| [DETECTOR_V31_INTEGRATION.md](DETECTOR_V31_INTEGRATION.md) | 当前专家检测工具接入 |
| [DEVICE_EVENT_CRITERIA.md](DEVICE_EVENT_CRITERIA.md) | 设备事件判定标准 |
| [DEEPANALYZE_COLAB.md](DEEPANALYZE_COLAB.md) | 深度分析试验与 Colab 部署 |

## 构建与发布

| 文档 | 内容 |
| --- | --- |
| [SOURCE_BUILD.md](SOURCE_BUILD.md) | 固定上游源码编译 |
| [BUILD_AND_RELEASE.md](BUILD_AND_RELEASE.md) | 桌面构建与内测打包 |
| [RELEASING_BETA.md](RELEASING_BETA.md) | 内测安装包发布流程 |
| [DEVELOPMENT_STORAGE.md](DEVELOPMENT_STORAGE.md) | 外置构建产物和个人数据 |
| [deploy/gateway-linux](../deploy/gateway-linux/README.md) | Linux 网关源码及历史升级合同 |

## 记录类

| 文档 | 说明 |
| --- | --- |
| [reviews/LOGIN_UX_AUDIT_2026-12-03.md](reviews/LOGIN_UX_AUDIT_2026-12-03.md) | 登录体验评审记录，反映当时状态 |

[RELEASE_NOTES.md](../RELEASE_NOTES.md) 保留已发布版本记录。旧检测算法、旧 Electron 迁移草稿和机器特定整理记录已退役，其原始证据仍在 Git 历史，不复制成第二套历史文档。

## 维护约定

文档描述的是**当前代码**。改动功能时同步改三处：对应模块的文档、[FEATURE_MAP.md](FEATURE_MAP.md) 里那张表、以及 `README.md` 的功能清单。只改代码不改文档，下一次核对就会重新出现偏差。

写文档时优先写清边界和已知限制，而不是罗列功能名。读者最需要知道的是"这个能力在什么条件下不可用"。