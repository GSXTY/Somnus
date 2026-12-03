# 账号登录与成员权限：现有 Ubuntu 网关升级

这是源码部署包，不包含服务器配置、密钥、账号数据库或 Windows 软件。
本轮账号存储使用独立 SQLite，不连接公司 RDS。SQL、深度分析和其他业务
路径继续被 nginx 拒绝；admin/member 仅控制账号管理权限。

## 上传后执行

将 **somnus-gateway-accounts.zip** 上传到服务器 `/opt/somnus-gateway`。
在已有 Workbench 交互终端中以 root 执行以下一段命令：

```sh
cd /opt/somnus-gateway
stage=$(mktemp -d /opt/somnus-gateway/accounts-upgrade-XXXXXXXX)
unzip -q somnus-gateway-accounts.zip -d "$stage" && bash -n "$stage/app/upgrade-accounts.sh" && bash "$stage/app/upgrade-accounts.sh" "$stage/app"
```

不要直接解压覆盖正在运行的 app，也不要用管道给初始化命令传密码。
脚本会停服务、保留旧 app 与私密配置备份、替换源码和该网关的 nginx site，
再以 `somnus-gateway` 服务用户初始化账号。已有账号会保留，不会重复创建管理员。
初始化时输入管理员用户名、显示名、密码及确认；密码由 getpass 隐藏输入，
没有默认值，不会输出到命令或日志。要求 12–128 字符、UTF-8 不超过 512 字节。

账号开关是私密 `gateway.env` 的：

```text
DATA_AGENT_GATEWAY_ACCOUNTS_DB=/var/lib/somnus-gateway/accounts.sqlite3
```

未配置或空值时账号功能默认关闭。数据库文件权限 600，目录 700，由服务用户所有。
脚本不会重签证书、修改 legacy token 或修改公司数据库配置；已有证书须已经包含
DNS:localhost（脚本会验证）。若旧部署仍存在 TLS upstream 名称不匹配，先按
README 的 `repair-localhost-tls.sh` 修复。

## 权限与会话

- 管理员可查看/创建成员、启用/禁用他人、重置密码。总成员数上限 100。
- 成员可查看自己、修改自己密码、退出登录。没有公开注册。
- 个人会话仅允许账号接口和健康检查，不继承 legacy SQL/深度分析权限。
- 会话最长 8 小时，数据库只保存会话 token 的 SHA-256；密码用 scrypt
  N=32768/r=8/p=3，单次约 32MiB，最多并发两次哈希。
- 禁用或重置密码立即撤销该用户全部会话；重新启用不会恢复旧会话。
- 禁止禁用当前管理员；并发操作也始终保留至少一位活跃管理员。
- 本人修改密码需验证当前密码，成功后退出全部会话，需要重新登录。
- 登录错误统一文案；SQLite 持久限流：每用户名最多 8 次/15 分钟、每真实
  客户端 IP 最多 60 次/15 分钟。成功登录清用户名额度但仍计客户端额度。
  nginx 覆写 X-Real-IP；后端仅信任实际 loopback 代理的单个合法 IP 值，
  不信任外部直连请求伪造的 X-Real-IP，也不读取 X-Forwarded-For。

## 完成与恢复

完成后，未登录 health 返回 401，其他业务路径仍返回 503。使用更新后的软件
在「设置 → 外部 Agent → 业务服务器」内登录并管理成员。登录令牌只由软件
在本机安全保存，不要把密码或 token 粘贴到聊天。

备份目录由脚本打印，位于 `/opt/somnus-gateway/backup-accounts-*`，含私密配置
及可能已有的账号 DB，请勿公开上传。失败时脚本尝试恢复旧 app/env/nginx site，
账号数据库始终保留，不自动回写旧数据库，因此不会抹掉本次交互创建的管理员。
恢复不是整个系统的原子事务；若恢复遇到系统错误，按备份路径人工恢复 app 与
配置后运行 `nginx -t`、重启服务。禁止用旧 DB 覆盖当前账号历史，除非管理员明确决定。

手动首次初始化（通常已由脚本完成）：

```sh
cd /opt/somnus-gateway/app
runuser -u somnus-gateway -- /opt/somnus-gateway/venv/bin/python -m data_gateway --config /etc/somnus-gateway/gateway.env init-admin
```

本包经过本机源码与合同测试；服务器实际部署和账号登录结果仍须在 ECS 上执行并确认。
