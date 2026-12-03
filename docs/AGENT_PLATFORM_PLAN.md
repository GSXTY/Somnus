# Somnus 当前架构与职责

当前桌面是 DSH Next 的 Somnus 原生工作台，产品身份为 `com.vvfly.somnusnext`。固定上游源码和本项目覆盖层分开维护；默认插件随构建预装，无需用户另行安装。

| 边界 | 实现 |
| --- | --- |
| 原生启动、登录生命周期、通知与内测更新 | `desktop/dsh_next/host/`、`electron/` 中受控 Host 支持模块 |
| DSH 工作台整合 | `desktop/dsh_next/client/` |
| 首页、反馈和文档等默认插件 | `plugins-ui/` |
| 登录、账号及共享 React 页面 | `page_design/frontend/src/` |
| 本机授权 API 与工具 | `server/`、`ai_assistant/` |
| 授权业务服务 | `data_gateway/`；部署源码在 `deploy/gateway-linux/` |
| SQL/聚合统计 | `agent_core/`，只读白名单约束不由客户端绕过 |
| 检测工具 | 当前 `DetectionGateway` 与专家运行结果接口；旧独立 viewer/MCP 已退役 |

登录先在线验证个人会话，未登录不启动聊天引擎或 ACP。短暂网络故障仅对同一已验证会话提供固定宽限，不能让初次启动离线解锁。原生 API、工具权限、账号范围和服务器业务授权分别验证；公开更新下载不接触业务账号。

服务器密钥、数据库地址和账号库留在服务器；客户端凭据使用系统保护，不把密码或令牌回传给页面。公开反馈摘要由提交者审核，原文和图片仅提交者/管理员访问；AI 草稿与公开摘要周报的输入边界不同。

检测结果是工程证据而非临床诊断。模型、统计和断网状态必须如实显示，不能用演示数据替代失败。用户数据、原始文件、历史批次和不可变周报不属于源码清理对象。

开发职责、所有权及 PR 规则以根 [AGENTS.md](../AGENTS.md) 和 [CONTRIBUTING.md](../CONTRIBUTING.md) 为准。构建验证、正式安装和服务器发布是不同验收步骤。
