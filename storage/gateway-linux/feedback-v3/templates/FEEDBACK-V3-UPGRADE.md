# 反馈 V3：可恢复撤回

新增提交者/管理员撤回及恢复；负责人无此权限。默认列表、看板、搜索、趋势和新周报排除撤回；已知 ID 也不能让其他成员读取。撤回保留原文和图片，所有者/管理员仍可查看，恢复前禁止改状态/管理/上传。

历史周报原始存储不变；受撤回影响的公开周报按原周范围重算当前可见公开记录，并标记 filtered_withdrawn / current_visible，界面不应称其原始快照。

上传 somnus-gateway-feedback-v3.zip 到 /opt/somnus-gateway，然后以 root 执行：

```bash
cd /opt/somnus-gateway
stage=$(mktemp -d /opt/somnus-gateway/feedback-v3-upgrade-XXXXXXXX)
unzip -q somnus-gateway-feedback-v3.zip -d "$stage" && bash -n "$stage/app/upgrade-feedback-v3.sh" && bash "$stage/app/upgrade-feedback-v3.sh" "$stage/app"
```

脚本保留账号、TLS、旧令牌、全部 SQLite 和截图，迁移 schema2→3，旧记录默认未撤回。失败恢复旧代码时，若它不能读取 schema3，则临时关闭反馈及周报，仅恢复账号服务；保留新数据库/截图，重试 V3，不覆盖旧数据库备份。备份位置由脚本输出。Pillow12.3.0、5MiB图片/512KiB JSON/128KiB公共响应限制不变。

服务器未由本机构建步骤远程更新；请执行上述命令后检查健康输出 schema3、定时器与客户端真实连接。
