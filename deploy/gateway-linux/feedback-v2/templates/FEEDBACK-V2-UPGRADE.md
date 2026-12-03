# 团队反馈 V2：迁移、真实统计与私有截图

适用已有账号/反馈网关。旧账号包和 V1 反馈包不会被本包覆盖；不修改公司数据库、
账号、TLS 证书或 legacy token。周报继续为规则汇总，不调用 AI。

## 上传升级

将 `somnus-gateway-feedback-v2.zip` 上传服务器 `/opt/somnus-gateway`，以 root 在
Workbench 执行。先在 ECS 真实 Bash 中检查语法，再运行升级：

```sh
cd /opt/somnus-gateway
stage=$(mktemp -d /opt/somnus-gateway/feedback-v2-upgrade-XXXXXXXX)
unzip -q somnus-gateway-feedback-v2.zip -d "$stage" && bash -n "$stage/app/upgrade-feedback-v2.sh" && bash "$stage/app/upgrade-feedback-v2.sh" "$stage/app"
```

脚本先安装 Python 3.10 兼容的 **Pillow==12.3.0** 二进制轮子并确认 WebP 解码能力，
需要服务器可以访问现有 pip 软件源；不安装不支持 Python3.10 的 Pillow13。
随后备份私密配置/代码，暂停网关、周报 timer 和在途 oneshot，共用周报锁，
使用 SQLite backup API 备份账号/反馈数据库（含 WAL 内容），再迁移反馈 schema。
已有管理员必须可用，不会创建新的空账号库来替代历史账号。

## 迁移保留什么

- 反馈 id、公开摘要、原文、原始 payload_hash、client_id 和历史周报 JSON 原字节保留。
- 新字段默认优先级 P2、负责人 null（待分配）、未归档；提交者与负责人是不同身份。
- 已解决旧记录仅在状态事件有时间证据时回填 resolved_at；没有证据保持 null，
  不把升级时间当作历史解决时间。原创建请求重试仍能找到迁移前记录。
- 归档是软归档，不删除反馈、原文、截图或历史报告。

数据库仍是独立的 `/var/lib/somnus-gateway/feedback.sqlite3`，与账号库分开。
截图也在该 SQLite 内私有存储，不开放公共文件目录或任意路径读取。

## 权限与截图

提交者/管理员可改优先级、分配活跃成员、归档。负责人还可跟进状态，但不会因此
获得原文或截图权限；原文、截图列表与截图内容始终仅提交者和管理员可读。
公开列表只有 has_raw、attachment_count 等标志，不含私有文件名、图片 URL 或二进制。

草稿中粘贴/拖放/选图先在本机预览；点击提交后先创建反馈，再按预览顺序串行上传。
每张使用幂等附件标识，重试保持原 position，不重复占位。首版不提供远端重排/删除。

只支持静态 PNG/JPEG/WebP；单图≤5MiB、每反馈≤10张且≤50MiB、团队图片总额度256MiB。
服务端核对签名、MIME、Pillow.verify 与完整像素 load；最多1200万像素、单边8192，
最多并发两个解码。拒绝 SVG/GIF/HTML、多帧 APNG/WebP、损坏图片和解压炸弹。
图片响应 no-store/nosniff，不通过文件名猜类型。

原文仍≤256KiB，JSON 提交≤512KiB；只有图片上传路径允许5MiB，账号路径仍16KiB。
公开反馈 JSON 响应上限128KiB，分页1–10条完整返回，不暗中裁掉老客户端的每页第9/10条。

## 真实统计口径

看板默认只统计未归档反馈；反馈页单独有全部/我提交/分给我/归档视图。
日期、产品、分类使用相同服务端条件。相对日期与自定义首尾日期均按上海时区整日。
待分配为未解决、未归档且负责人为空；高优先级待办为 P0/P1 且未解决、未归档。

新增趋势按 created_at，解决趋势按 resolved_at 事件日期，可包含范围内解决的较早反馈，
两者不能相减当作存量。历史缺少 resolved_at 的已解决记录不伪造趋势点。
统计来自 SQLite 聚合，不是预览数据；默认负责人不自动填成提交者。

历史周报不重新生成。之后周报仍按服务器提交时间统计完整周，包含已归档的历史提交，
与当前未归档看板口径不同；继续保留来源 id/明确截断标志和 rules-v1/not_enabled 标记。
周一09:00（Asia/Shanghai）的 Persistent timer 与手动补周方式沿用 V1。

## 失败恢复特别说明

备份路径由脚本打印，内容含私密配置与数据库，禁止公开分享。
回滚永远不把旧 DB 副本覆盖当前数据库：V2 启动后可能已有新反馈/新截图写入。

**V1 代码无法打开 schema2。** 若本次首次迁移后升级失败、恢复了旧代码，脚本会仅暂时
清空 `DATA_AGENT_GATEWAY_FEEDBACK_DB` 启用项并停用旧周报 timer，保留完整 schema2 数据库
和图片，先恢复账号登录服务；此时团队反馈会提示未启用/需升级。重新运行 V2 升级即可
继续使用原 schema2 数据，不要手动覆盖旧反馈 DB。若本来就是 V2，则恢复兼容代码和原配置。

这不是全系统原子事务；系统命令恢复失败仍需管理员按打印备份路径处理。
升级不会重签 TLS、恢复旧账号库或删除任何历史数据。

验证（不打印密码、token、客户原文或图片）：

```sh
systemctl status somnus-gateway somnus-feedback-weekly.timer --no-pager
systemctl list-timers somnus-feedback-weekly.timer --no-pager
journalctl -u somnus-feedback-weekly.service -n 30 --no-pager
```

脚本用既有私密 legacy token 仅验证 health 的 accounts/feedback/schema2 标志及 SQL/Deep
仍关闭，不把 legacy token 变成反馈权限。实际功能需要在软件中用个人账号登录。
本机测试不等于已经在 ECS 部署；服务器仍需管理员上传并执行上述命令。
