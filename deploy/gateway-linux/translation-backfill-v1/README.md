# 当前已有 App 反馈的中文摘要补齐

本运行包用于已经安装 zh3 且已完成一次试译的 Somnus 服务器。它不安装新服务、不替换服务器代码、不重新分类，也不更新本机正式版或测试版程序。只把本次冻结的现有、有效 ready、非人工复核、仍需要中文展示的 AI 摘要放入既有补译队列。

## 上传后执行

把 ZIP 和 SHA256SUMS 上传到服务器 /opt/somnus-gateway，执行：

```bash
cd /opt/somnus-gateway
sha256sum -c SHA256SUMS
unzip somnus-app-feedback-chinese-backfill-20261211-v1.zip -d app-feedback-chinese-backfill-20261211-v1
sudo python3 -B app-feedback-chinese-backfill-20261211-v1/runner.py plan
sudo python3 -B app-feedback-chinese-backfill-20261211-v1/runner.py apply
sudo python3 -B app-feedback-chinese-backfill-20261211-v1/runner.py status
```

不带 action 等同 plan。plan 和 status 只读、不付费、不建队列。用户已授权补齐当前已有摘要；apply 才冻结本次身份快照并入队，不要求逐条确认。包自动发现原 systemd 服务、venv、私有配置选定的数据库和原服务账号；由原服务身份写 sidecar 及快照，避免 root 文件阻挡现有 worker。

原分钟 timer 每分钟最多尝试一条已批准补译，且服从既有模型启用状态、限流、输出预算、锁、熔断和冷却。52 条候选通常需要约 52 分钟以上，不保证固定完成时间。apply 本身不发模型请求；它返回排队结果。之后可重复 status 查看进展。

## 如何读状态

inventory 显示当前总量、already_chinese（原摘要已中文）、human_review（人工复核，保留）、analysis_failed、analysis_needs_review、analysis_not_ready、invalid_ready_text 和 needs_translation。translation 显示验证过的 translation_ready、queued、processing、failed、needs_review 等。

frozen_batch.complete 只在本次冻结的全部候选均已有匹配、验证过的中文展示结果时为 true，不能用全局历史 ready 数代替本批结果。analysis_failed / 未分析条目没有可补译摘要；人工复核不被覆盖。存在失败或待人工复核时，不能把整个反馈库描述为“全部补齐”。current_ready_ai_complete 仅针对当前可补译 AI ready 范围；all_feedback_complete 在其他类别存在时为 false。

重复 apply 使用同一个私有快照，不把后来新增的反馈加入当前批次。原文、分析结果或人工复核已变化的冻结候选会被跳过并单独计数，不重新分类。快照不含原文或摘要正文，固定保存在原数据库同目录的 translation-backfill-current-20261211.json，权限600。不要手工删除快照来扩大本次批次。

## 预算和边界

预算是既有 sidecar 的绝对累计付费上限，最大100，包含此前试译已花费额度，不是每批100。已有 approved_total 不会下降。计算上限包含已花费、已有 queued/processing 未付费任务保留额度及本批新增需付费唯一任务；已验证可复用译文不重复加预算。每次调用原 enqueue 最多20条，并保持原任务幂等和复用逻辑。

若本次候选超过可用累计额度，只入队本次冻结快照内能够容纳的部分；remaining_blocked_by_lifetime_cap 明确报告剩余。拆成20条不会重置或绕过100上限。结果不明 needs_review 和已有 failed 不会自动重试，不会通过重建任务逃避付费证据。并发出现本批以外的新待付费队列时，会拒绝再次 apply，保留已经入队的工作。

原 pipeline_results、分类、证据、来源修订、人工复核、处理记录和账号库均不改写。仅既有中文展示 sidecar 的队列/预算/审计变化；原 worker 继续处理。API Key/密码/证书只在服务器原服务中使用，本包不导出、不打印。

## 验证与当前限制

源码来自最新 main ed9e6aa633bc93a42e3ad8b199ad8332b42bccf9 的兼容 zh3 契约；任务分支 feat/app-feedback-chinese-backfill-20261211。运行时会核对既有翻译模块语义、策略和当前结果投影，未知版本拒绝执行。

本包经过本地合成测试；制作环境没有可用的 Somnus SSH 连接，因此尚未在真实服务器执行，也没有宣称线上已补齐。当前需要的动作是由部署负责人上传一次并执行上述命令。无需发送密码、Token 或私钥。

跨平台合成测试（源码仓库根目录运行）：

```bash
python -B deploy/gateway-linux/translation-backfill-v1/test_batch.py
```

本包不是服务升级器，无 --apply 升级或卸载流程。已运行的补译不能用旧 sidecar 数据库覆盖回退，否则会丢失真实付费和操作证据。需要停止等待处理时，先查看现有服务状态和本批记录，由部署负责人按既有运维流程处理。
