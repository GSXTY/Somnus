# App 反馈操作记录：服务器增量升级 v1

只增加已登录成员/管理员的只读操作记录查询。复用现行 R12 handling_events 和生命周期撤销投影；没有迁移、重新同步、模型调用或数据库内容更新。不读取 App 原始正文，也不开放数据库 SQL 权限。

服务端只变更三个 Python 文件：service.py 中新增一个查询方法、routes.py 中注册受认证 GET、独立 operation_queries.py。service.py 使用方法级补丁，保留已有中文摘要等其他代码。依赖语义和读库适配器不符合预期时检查失败，不能用 --apply 跳过。

默认部署目录是 /opt/somnus-gateway/app，Python 是现有 /opt/somnus-gateway/venv/bin/python，沿用现有 gateway.env、服务器证书、账号库和专用 handling 数据库。读取现有 systemd 服务事实，不打印私有配置。

## 上传与执行

把 ZIP 和 SHA256SUMS 上传到 /opt/somnus-gateway，在该目录执行：

```bash
sha256sum -c SHA256SUMS
unzip somnus-feedback-operations-20261210-v1.zip -d feedback-operations-20261210-v1
sudo python3 -B feedback-operations-20261210-v1/upgrade.py
```

只有输出 check:true 才继续：

```bash
sudo python3 -B feedback-operations-20261210-v1/upgrade.py --apply
sudo python3 -B feedback-operations-20261210-v1/upgrade.py --status
```

check 默认只读，验证包内哈希、现行 Python 语义、数据库 schema、现有 systemd 运行身份/路径、候选模块的禁数据库/禁网络导入和 GET 方法。没有连接模型或外部业务库。

apply 先备份本次目标文件及现有配置的校验副本，暂停原 timer 并等待已有 worker 完成（不杀 worker），停止网关，制作四个 SQLite 在线备份副本，再原子替换三个源码文件。nginx 仅新增 operation-records 的精确 GET 入口，引用既有可信 upstream snippet；不修改证书、TLS 校验、私有环境或数据库。保留未知服务器块会拒绝自动修改。运行 nginx -t，恢复原有服务和 timer，验证本地 HTTPS 入口无登录应返回 401。失败自动恢复代码和路由；所有历史数据库记录原地保留。

status 的 installed:true 和 gateway_active:true 证明已安装且服务在线，不证明真实账号和 AI 调用已联调。客户端还要更新对应 app-test 后登录个人账号测试“谁在什么时候改了什么”和“我处理了哪些 App 反馈”。“我”由当前登录身份决定，“处理”按尚有效的 meaningful 事件计数，当前负责人不是操作人。日期按 Asia/Shanghai。

## 回退

apply 输出 backup 绝对路径。使用该路径：

```bash
sudo python3 -B feedback-operations-20261210-v1/upgrade.py --rollback /opt/somnus-gateway/backups/feedback-operations-实际时间戳
```

回退校验备份与当前目标归属；有后续其他版本修改时拒绝覆盖。只回退本次源码和 nginx 精确入口，不回退任何数据库，不丢弃升级后新操作。

## 已知限制

已基于本地合成环境测试；本次交付未登录真实服务器、未部署、未做真实账号 AI 端到端验收。包不能绕过不匹配的部署检查。服务器存在自定义目录/服务配置时，需要部署负责人审查 facts，不能盲目覆盖 app 目录。

源码中 prepare.py 使用 --baseline-root 指向升级前源码；--source-root 指向本次任务源码；--output 为新的源码外目录。闭合文件白名单不包含凭据、用户数据、二进制和桌面应用。
