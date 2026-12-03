# 团队问题反馈：服务器升级

本包用于已经完成账号登录升级的 Ubuntu 22.04 网关。只有已登录成员能使用反馈；
公司 RDS、SQL、深度分析仍不启用。没有 AI 请求、模型密钥或付费服务。

## 上传并运行

将 `somnus-gateway-feedback.zip` 上传到服务器 `/opt/somnus-gateway`，在 Workbench
管理员终端执行以下一段命令。先在服务器检查 Bash 语法，再进行升级：

```sh
cd /opt/somnus-gateway
stage=$(mktemp -d /opt/somnus-gateway/feedback-upgrade-XXXXXXXX)
unzip -q somnus-gateway-feedback.zip -d "$stage" && bash -n "$stage/app/upgrade-feedback.sh" && bash "$stage/app/upgrade-feedback.sh" "$stage/app"
```

脚本要求已有账号 DB 和活跃管理员，不会创建替代账号库或再次初始化管理员。
它先备份私密配置和旧代码，暂停网关/周报 timer/正在执行的 oneshot，持同一周报锁，
使用 SQLite backup API 备份数据库（包含可能的 WAL 记录），再替换源码/nginx site。
证书、legacy token、账号库及现有反馈数据均保留；不重签 TLS，不修改公司数据库设置。
若现有账号或反馈库使用自定义路径，脚本会停止，交由管理员审查，不擅自迁移。

新增私密配置只有：

```text
DATA_AGENT_GATEWAY_FEEDBACK_DB=/var/lib/somnus-gateway/feedback.sqlite3
```

反馈库与 `/var/lib/somnus-gateway/accounts.sqlite3` 分离。数据目录由服务用户所有，
目录权限 700、数据库 600。账号/反馈备份包含私密数据，备份目录为 root-only，禁止公开分享。
失败时脚本尝试恢复代码和配置，始终保留当前数据库，不自动回写旧 DB 覆盖新历史。
这不是全系统原子事务；若系统命令恢复失败，应由管理员按打印备份路径恢复服务。

## 权限与导入

- 全体已登录成员共享标题、人工审核过的公开摘要、分类、产品、来源类型、作者和状态。
- 原始聊天记录及原文件名仅提交者和管理员能单独读取，不进入列表、周报或模型提示。
- 标题/摘要必须单独明确填写，摘要不会从原文自动截取。提交者应先检查摘要是否含客户隐私。
- 原文导入仅 TXT/MD/CSV/JSON 的 UTF-8 纯文本，不执行文件内容、不读取服务器文件路径。
- 原文最多 256KiB，整体 HTTP 提交最多 512KiB；所有列表分页最多 10 条。
- 提交者与管理员可改为 `new`、`in_progress`、`resolved`，其他成员只能看公开内容。
- 同一提交者的 client_id 幂等；不同内容不能复用同一标识。每人最多 100 次/24小时；
  团队最多 20000 条、原文总额度 256MiB，避免 2核2GB 服务器被无限上传占满。

分类选择 `auto` 时只按公开标题/摘要/产品的固定关键词规则分类，标记 `classification=rules`，
不读取原文、不是 AI 语义理解。也可由提交者手动选择分类。

## 服务器每周自动汇总

`somnus-feedback-weekly.timer` 每周一 **09:00（Asia/Shanghai）** 唤起独立 oneshot。
不需要软件或客户端保持打开。第一次升级会以服务用户执行一次，并验证 timer/oneshot。

统计区间是上周一 00:00 至本周一 00:00（上海时区，结束不含），按服务器提交时间统计。
导入旧聊天在本次提交时计入反馈，不冒充原始聊天日期。状态为生成时快照。
周报只读取公开列，按分类统计全部记录，产品显示前20项，问题分组显示前10项。
生成结果保存到独立反馈库，同一完整周幂等且不覆盖历史报告。

显示截断时有 `questions_truncated/question_group_count` 及
`source_ids_truncated/source_issue_count`。来源 ID 最多显示200个；可使用反馈列表的
`week=YYYY-MM-DD` 周一日期筛选并分页查阅该周全部记录。统计总数不会因为展示截断丢失。
明确标记 `method=rules-v1`、`model_status=not_enabled`，不伪称 AI 总结。

Persistent timer 会在机器恢复后补运行；CLI 从最早反馈/已有报告补齐缺少的完整周，
每次最多52周，超出时打印 `pending_weeks`，可由管理员再次执行补齐。当前周/未来周拒绝生成，
防止提前冻结不完整周报。无历史反馈时第一次生成上周空报告，便于验证。

验证命令（不输出密码/会话 token/原文）：

```sh
systemctl status somnus-gateway somnus-feedback-weekly.timer --no-pager
systemctl list-timers somnus-feedback-weekly.timer --no-pager
journalctl -u somnus-feedback-weekly.service -n 30 --no-pager
```

手动补齐（与 timer 使用同一服务用户/锁，不需要客户端或模型）：

```sh
cd /opt/somnus-gateway/app
runuser -u somnus-gateway -- /usr/bin/flock -n /var/lib/somnus-gateway/feedback-weekly.lock /opt/somnus-gateway/venv/bin/python -m data_gateway --config /etc/somnus-gateway/gateway.env weekly-feedback
```

nginx 仅放行精确健康/账号/反馈路径，反馈专用512KiB限额不会扩大旧账号路径的16KiB限额；
其他业务仍503。升级末尾在本机用已有私密 legacy token 验证新 capability，不打印凭据；
它不会把 legacy token 变为反馈授权，反馈始终要求个人账号 session。

服务器实际升级需由管理员上传并执行；本机源码/合同测试不等于已经在 ECS 部署成功。
