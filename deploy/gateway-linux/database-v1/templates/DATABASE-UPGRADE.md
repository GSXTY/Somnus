# 团队只读数据库接入

允许所有已登录且启用的 admin/member 使用同一白名单只读 SQL/schema/query/ask/propose。无模型配置时 SQL建议保持关闭；深度分析、仪表盘、用户数据接口不开放。原账号、TLS、反馈V3与周报保留。

前提：服务器 /etc/somnus-gateway/db-check.env 的 ANALYTICS_DB_URL 已实测只读 SELECT；本包只含21个表名的白名单，不含数据库凭据。切勿把 db-check.env 上传到会话或放入此压缩包。

上传 somnus-gateway-database-v1.1.zip 至 /opt/somnus-gateway，以root执行：

```bash
cd /opt/somnus-gateway
stage=$(mktemp -d /opt/somnus-gateway/database-upgrade-XXXXXXXX)
unzip -q somnus-gateway-database-v1.1.zip -d "$stage" && bash -n "$stage/app/enable-database.sh" && bash "$stage/app/enable-database.sh" "$stage/app"
```

脚本先备份代码/config/nginx/SQLite，保留TLS和账号。将已验证URL写入私有gateway.env，显式开启admin,member角色；SQL表白名单不扩增，最多200行/15秒。失败恢复代码和配置，不写入远端数据库；反馈schema升级后的数据库不回滚覆盖，旧代码不兼容时暂时禁用反馈以恢复登录。凭据与响应不输出。

验收：管理员/成员health均应sql_enabled=true，未登录或停用/过期会话不可查询，深度始终false。仅配置模型才能sql_proposal_enabled=true。需客户端选择实际已登录账户连接，legacy原有权限不变。本机构建不等于已远程部署。
