# 反馈周报 AI：服务器升级

适用于已经部署 `feedback-ai-v1`、已配置统一 AI profile 且反馈 AI 整理可用的 ECS。直接复用服务器当前模型、供应商与密钥，不需要重新填写 Key。升级只更新周报代码，不更新本机 Somnus 客户端。

## 1. Windows 下载并上传

下载 `somnus-weekly-ai-upgrade.zip` 和同目录 `SHA256SUMS`。在 Windows PowerShell 中校验 ZIP：

```powershell
Get-FileHash .\somnus-weekly-ai-upgrade.zip -Algorithm SHA256
Get-Content .\SHA256SUMS
```

两者完整的 64 位 SHA-256 应一致。通过现有 ECS 上传方式，将两个文件上传至服务器 `/opt/somnus-gateway/`。以下命令全部在 **ECS 的 Linux 终端**执行，不是在 Windows 执行。

## 2. ECS 校验并安装

```sh
cd /opt/somnus-gateway
sha256sum -c SHA256SUMS
unzip somnus-weekly-ai-upgrade.zip -d weekly-ai-upgrade
sudo python3 weekly-ai-upgrade/upgrade_weekly_ai.py
```

解压目录必须是新目录；如果已经存在，请使用新的空目录名，并相应修改最后一条命令。升级器验证包内每个文件摘要，仅替换明确列出的三个服务器 Python 文件和两份说明。备份位置会在结果中输出。校验或既有服务配置不匹配时停止；导入检查、重启或运行状态检查失败时恢复代码和服务文件。

升级不读取私有配置内容，不替换 env、证书、账号库、反馈库、统一 AI profile 或密钥，不修改 nginx。它从现有网关服务启动命令取得配置文件路径，供缺失的 weekly service 复用。已有 weekly service 的启动命令保留。

## 3. 确认服务与定时器

```sh
sudo systemctl is-active somnus-gateway.service
sudo systemctl is-enabled somnus-feedback-weekly.timer
sudo systemctl show somnus-feedback-weekly.timer -p ActiveState -p Persistent -p TimersCalendar
sudo systemctl list-timers --all somnus-feedback-weekly.timer
sudo systemctl show somnus-feedback-weekly.service -p User -p ProtectSystem -p ReadWritePaths -p ExecStart
```

预期网关 `active`；timer 计划为 **每周一 09:00 Asia/Shanghai（北京时间）**。升级器保留已有 timer 的 active/enabled 状态及 `Persistent` 设置：原来 active 的仍 active，原来 disabled 的保持 disabled，原来未运行的不会自动启动。weekly service 使用 `somnus-gateway` 用户、`ProtectSystem=strict`，只允许在 `/var/lib/somnus-gateway` 写运行数据。若原 timer/service 未安装，升级器会安装与现有网关配置路径匹配、`Persistent=true` 的版本并 enable，但不启动它。

**本次安装不会运行周报 CLI，也不会启动或重启 timer，不会主动触发 AI 或旧周补跑。** 已运行的 timer 保持正常调度，周一会针对本次新建的最近完整周尝试 AI，可能产生模型费用。原有 `Persistent=true` 的掉线补跑能力保留；将来重启机器或显式启动一个未运行的 timer，可能立即补跑错过的任务并产生 AI 费用。更早的历史追赶仍使用规则，既有规则周报不会被自动覆盖。

如果 timer 原来未运行或本次才首次安装，确认接受上述可能的补跑费用后，可在 ECS 显式启动：

```sh
sudo systemctl start somnus-feedback-weekly.timer
sudo systemctl list-timers --all somnus-feedback-weekly.timer
```

这一步启动的是 timer，不是 weekly service；它不是安装验证的必做命令。

若原 timer 是 disabled，希望以后开机也自动调度，可另行执行 `sudo systemctl enable somnus-feedback-weekly.timer`；enable 本身不会启动 timer。

## 4. 可选：明确补一次历史 AI

只有希望补充某一份已有规则周报时才执行；**这一步可能产生模型费用**。日期必须替换为你要补充的、已结束的北京时间周一，并且该周规则报告已经存在。下例只演示一周，安装不需要执行：

```sh
cd /opt/somnus-gateway/app
sudo -u somnus-gateway /opt/somnus-gateway/venv/bin/python -B -m data_gateway --config /etc/somnus-gateway/gateway.env weekly-feedback --ai-week 2026-11-23
```

如果现有网关使用其他配置路径，请使用 `systemctl show somnus-gateway.service -p ExecStart` 显示的 `--config` 路径。不要上传、粘贴或打印配置内容及 Key。不要批量循环历史周，也不要为验证安装而手动启动 weekly service。

AI 结果保存在独立的 `/var/lib/somnus-gateway/feedback-weekly-ai.sqlite3`，由服务用户写入；原规则周报保持不变。原有周报 GET 返回会附带 AI 字段，无需新增 nginx 路由。如果当前客户端未展示这些字段，服务器升级本身不会改变客户端页面。

同一周已提交的 AI 尝试严格幂等：`ready`、`failed`、`pending`、`stale`、`empty` 均返回原状态，不会再发起模型请求或重试收费。`not_enabled` 表示此前未调用模型，启用既有配置后可显式补充首次 AI。失败需要人工诊断，不要删除 sidecar 或手动清除任务记录来重试。

若该周有反馈被撤回，该周只显示当前可见反馈的规则统计，不生成或展示 AI；CLI 返回 `stale` 且不收费。本轮不会在撤回后自动重新整理 AI。

如果模型请求已发出后才发生撤回，会丢弃 AI 叙述，但这次已发出的请求仍可能计费，不会自动重试。

## 5. 安装失败

升级器会恢复原代码和它修改的 unit 文件，恢复原 timer enable 状态，并尝试重启原网关；timer 从未被停止或启动，原来的运行状态保留。先检查网关和 timer 状态，解决提示的问题后重新执行升级。不要直接启动 weekly service；不要删除原反馈数据库或 AI sidecar。完整限制与回滚说明见 `docs/WEEKLY_FEEDBACK_AI.md`。
