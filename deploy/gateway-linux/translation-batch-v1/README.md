# 中文摘要补译：小批顺序提速

此窄升级用于已安装 zh3、正在排空既有补译队列的服务器。只替换 data_gateway/app_feedback_pipeline/translation.py。原网关和本机 app/app-test 都不改，不增加 worker/cron，不重新入队，不重新批准预算；现有30次累计预算和100上限继续生效。

原定时 worker 每轮分类/同步流程不变，随后最多顺序补译5条，成功请求间隔至少5秒。整批持有原有全局租约，始终单并发。补译窗口至多240秒；分类/同步加补译调度窗口至多360秒，每次请求前预留90秒请求超时和5秒提交余量。具体速度取决于模型响应和已有冷却，不能保证每分钟固定完成5条。

单次 translate-run-once CLI仍只处理1条，成功常规间隔仍60秒。仅定时小批使用5秒成功间隔。已有60/300秒冷却不清零，成功期间新写入的更长冷却通过max保留；429、认证失败、结果不明、验证熔断、预算不足、忙碌立即停。返回真实停止状态以及已成功条数，不把部分失败说成整批成功。

## 上传执行

上传 ZIP 与 SHA256SUMS 到 /opt/somnus-gateway：

```bash
cd /opt/somnus-gateway
sha256sum -c SHA256SUMS
unzip somnus-translation-batch-20261211-v1.zip -d translation-batch-20261211-v1
sudo python3 -B translation-batch-20261211-v1/upgrade.py
```

check:true 后：

```bash
sudo python3 -B translation-batch-20261211-v1/upgrade.py --apply
sudo python3 -B translation-batch-20261211-v1/upgrade.py --status
```

默认只读预检包内哈希、现行zh3源码语义、现有worker命令/身份、候选禁数据库/网络导入及实际systemd超时。TimeoutStartUSec和RuntimeMaxUSec必须≥420秒或infinity，支持常见7min/420s格式，未知或更短值拒绝；不修改超时配置。

apply暂停原timer并等待当前worker自然退出，最多等待360秒并显示等待提示。绝不stop/kill正在处理的worker；超时不换代码并恢复timer。空闲后备份原模块、原子替换并校验，恢复原timer；失败且目标仍属于本次新/旧版本时恢复原模块。若异常期间有外部修改，保留其文件、拒绝自动覆盖并恢复原timer，备份receipt会记录回退冲突。暂停timer命令本身超时也会尝试恢复原先活跃的timer。无需重启网关，无需再次入队。先前尚未到期的60秒成功冷却仍会自然等待一次。

status只读显示原全局budget和任务counts。ready/processing/queued表示进度，failed/needs_review不能当完成。原文、分类、证据、人工记录、来源快照、已付费标记及队列内容均保留。

## 回退

apply输出backup路径。如需回退：

```bash
sudo python3 -B translation-batch-20261211-v1/upgrade.py --rollback /opt/somnus-gateway/backups/translation-batch-实际时间戳
```

回退同样等待worker自然退出；只恢复代码，保留此期间新增结果和付费证据。有后续代码更新或备份损坏则拒绝覆盖。不使用旧数据库抹除历史。

优化后旧PR22一次性补齐运行包的整模块指纹会不匹配；它不是本次升级或原队列继续排空的依赖，不要重入队或重新扩大额度。继续用本包--status或原服务完整环境下既有translate-status查进度。

制作环境未连接真实服务器。本包通过本地合成验证，真实安装及加速效果仍需上传执行后核对，不能把本地测试说成线上已更新。无需提供密码或模型密钥。
