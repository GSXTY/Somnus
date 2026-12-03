# 服务器运营概览升级

所有启用且已登录的 admin/member 可查看同21表白名单的聚合运营概览；个人用户详情、深度分析仍不开放。原SQL、TLS、账号、反馈V3及周报保持。首页不返回userid/name/phone/device逐条记录，users和alerts为空。

统计保持原口径：默认昨日KPI与近7天趋势；YA70使用AVG(ahi)，YA50使用breath_event_index原表上报指标，不改成加权AHI。仅接受source=live和model，拒绝未知/重复参数，不支持日期参数；没有字段/数据源失败明确不可用，不回退演示数据。

前提：/etc/somnus-gateway/db-check.env中ANALYTICS_DB_URL为已验证只读账号。本包只有21个表名，绝不包含该文件或凭据。升级会在停服前验证数据库schema、SELECT1及真实聚合概览可用；启动后用服务器本机私有legacytoken再次验证HTTPS聚合概览，不打印指标/行/凭据。

上传 somnus-gateway-dashboard-v1.zip 至/opt/somnus-gateway，root执行：

```bash
cd /opt/somnus-gateway
stage=$(mktemp -d /opt/somnus-gateway/dashboard-upgrade-XXXXXXXX)
unzip -q somnus-gateway-dashboard-v1.zip -d "$stage" && bash -n "$stage/app/enable-dashboard.sh" && bash "$stage/app/enable-dashboard.sh" "$stage/app"
```

显式开启DATA_AGENT_GATEWAY_ACCOUNT_DASHBOARD_ENABLED=1与admin,member SQL角色，保持深度关闭。备份/恢复代码、私有配置及Nginx，SQLite backup API保WAL；不写远端DB，现有反馈/图片不回滚覆盖。旧代码无法读schema3时仅暂时禁用反馈以恢复登录，保数据等待重试。Windows构建未执行ECS升级，须用户运行并查看PASS。
