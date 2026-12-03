# 反馈周报 AI：行为与运维边界

## 配置与数据

此升级建立在已经可用的反馈 AI 之上。服务器周报复用 `DATA_AGENT_GATEWAY_FEEDBACK_AI_CONFIG` 指向的既有统一 profile，并使用当前已保存的 AI 状态。不要新增供应商、不重新配置 Key，也不要把私有配置打入升级 ZIP。

原反馈数据库及已生成的规则周报不迁移、不删除、不覆盖。AI 内容采用独立 SQLite sidecar，默认路径为 `/var/lib/somnus-gateway/feedback-weekly-ai.sqlite3`。已有配置若设置 `DATA_AGENT_GATEWAY_FEEDBACK_WEEKLY_AI_DB`，可覆盖此路径；自定义路径必须允许 `somnus-gateway` 写入，且位于 systemd `ReadWritePaths` 授权范围。通常无需设置该变量。

不要用 root 预先创建 sidecar。正常由 `User=somnus-gateway` 的网关或 weekly service 创建。服务使用 `ProtectSystem=strict` 与 `ReadWritePaths=/var/lib/somnus-gateway`，不放宽到整个磁盘。升级器不会读取 env、profile、Key、证书或数据库内容。

## 周期与显式补生成

| 触发方式 | 行为 | AI 费用可能性 |
| --- | --- | --- |
| 执行升级器、导入检查、重启网关 | 仅安装和检查，不生成报告 | 无 |
| 升级器处理 timer | 已有 active/enabled/Persistent 保留；缺失则 enable 不 start | 不主动触发 |
| 周一 09:00 北京时间正常 timer | 使用原 `weekly-feedback` 命令；本次新建的最近完整周尝试 AI | 有 |
| 较早历史周的规则追赶 | 使用规则生成，已有规则报告保持不变 | 无自动历史 AI |
| `weekly-feedback --ai-week YYYY-MM-DD` | 明确为已有的完整周规则报告补充 AI sidecar | 有 |
| 用户显式 start 未运行 timer 或系统重启 | 既有 `Persistent=true` 可能立即补跑错过的任务 | 有 |

AI 未配置、不可用或失败时仍保留规则结果。AI 是附加分析，不负责修改反馈条目状态、归属、原文或规则报告。不要把周报接口读取当作生成命令；既有 GET 只读取报告及其附加字段。

**撤回限制：**只要某周有反馈被撤回，该周仅展示当前仍可见反馈的规则统计，不生成或展示 AI 内容；显式 CLI 返回 `stale`，不会收费。本轮不支持撤回后自动重新整理 AI，也不暴露已撤回反馈的旧 AI 摘要。原规则快照本身仍不改写。

若撤回发生在模型请求已经发出之后，AI 叙述会被丢弃并标记 stale，但已发生的外部请求仍可能计费；系统不会自动重试。

## 升级器事务

1. 验证完整 allowlist、包内每个文件 SHA-256、已部署 `feedback-ai-v1`、应用路径与现有服务配置。
2. 将被替换的代码及 unit 文件备份到 `/opt/somnus-gateway/backups/weekly-ai-UTC时间/`；`manifest.json` 记录原文件是否存在。
3. 取得与原 weekly service 相同的 `feedback-weekly.lock` 排他锁，原子替换明确允许的文件；不停止、启动或重启 timer，也不调用 weekly service。若 weekly service 正在执行或已持锁，安装会在修改前退出。升级恰好撞上计划时间时，原 `flock -n` 任务会退出，不会读取混合版本代码或触发 AI；应避开周一 09:00 的维护时段。
4. 使用现有 `/opt/somnus-gateway/venv/bin/python` 做 Python 3.10 语法与模块导入检查；不加载私有配置，不调用模型。
5. daemon-reload、重启网关、确认持续 active；仅新安装的 timer 会 enable，已有 enabled/disabled 状态保留，不执行 start 或 restart。不会执行 `systemctl start somnus-feedback-weekly.service`。
6. 失败则恢复代码与 unit、原 enable 状态，尝试重启原网关；timer 原运行状态不变。输出备份位置及原 timer 状态，不输出敏感服务日志。

仅允许更新：`data_gateway/feedback.py`、`data_gateway/feedback_ai.py`、`data_gateway/__main__.py` 及这两份中文说明。不包含前端、客户端、本机打包内容、env、证书、账号、数据库、附件、运行日志或 nginx。包根放置升级器、README 与全 payload 摘要，ZIP 本身另有完整 SHA-256。

## 定时器安装

已有 `somnus-feedback-weekly.timer` 主文件及 `Persistent` 设置保留，校验其周一 09:00 Asia/Shanghai 和目标 service。不新增 timer 覆盖文件。若 timer/service 缺失，则安装同名 unit，timer 使用原计划和 `Persistent=true`，仅 enable 不 start；配置路径从既有网关 `ExecStart --config` 取得，虚拟环境取应用同级 `venv`。任何不匹配的自定义服务配置先退出供人工检查。

另设 service 独立覆盖文件 `somnus-feedback-weekly.service.d/90-weekly-ai-timeout.conf` 将 `TimeoutStartSec` 延长到 300 秒，保留原启动命令及沙箱边界，以容纳模型请求截止时间。

原有 `Persistent=true` 保留服务器掉线后的恢复补跑能力。本次升级不主动启动 timer，因此不会因升级器启动一个原本未运行的 timer 而立即补跑。之后用户显式 start 未运行 timer 或重启服务器时，可能补跑错过的任务并产生 AI 费用。管理员确有需要时，也可按快速说明中的显式 `--ai-week` 单周命令补充历史 AI。

## 回滚和检查

正常安装输出备份目录。自动回滚只针对本次替换的代码与 unit，不回滚、删除或改写数据库；sidecar 与规则历史保留。若自动恢复网关仍失败，在 ECS 本地检查 `systemctl status somnus-gateway.service`，不要将含敏感信息的日志公开。

手工恢复时，先记录 timer 的 active/enabled 状态，并选择无 weekly 任务运行的维护时段。按备份 `manifest.json` 将存在的文件恢复；原本不存在的文件则移除本次新增版本。运行现有 venv 的导入检查，再 `systemctl daemon-reload`、重启并确认网关，并恢复原 enable 状态。无须停止或重新启动原 timer；若人工停过它，重新启动 `Persistent=true` timer 可能立即补跑，应提前了解费用影响。不要恢复或替换 `/etc/somnus-gateway/gateway.env`、任何 Key、TLS 文件及数据库。

此包需在 ECS 实际环境执行后才能确认服务、目录权限、timer 和外部模型可用。构建验证仅进行无网络语法及包完整性检查；安装时再使用服务器现有 venv 导入检查。本次交付不部署服务器，也不调用真实付费 API。
