# App 反馈操作记录 MCP

当前原生工作台和公司 ACP 会话内置只读 `feedback-records` MCP，工具包括：

- `query_app_feedback_operations`：查询实际操作人、操作时间、操作类型及字段修改前后值；支持 `item_id`、原始 App `source_id`、操作人 `actor_id`、`mine`、`handled_only`、`start_date/end_date` 和 `offset/limit`。
- `get_my_handled_app_feedback`：由当前登录账号确定操作人，只计入有效的实际处理事件，不能传入他人身份。当前负责人、只分配负责人或只修改优先级不等于本人处理。已撤销进展或撤销计入的历史事件保留审计，但不再计入处理。

示例提问：

> 我在 2026 年 12 月 1 日至 10 日处理了哪些 App 反馈？
>
> App 反馈 19283 是谁在什么时候修改的？请列出字段原值和新值。

`total` 是符合筛选的操作事件数量，`distinct_feedback_count` 是去重反馈数量；`items` 每行是一条操作，包含 `item_id/source_id`。模型须沿 `next_offset` 翻页，不得把第一页或事件数称为全部反馈数量。日期范围按上海时区，起止日都包含，筛选操作时间而非反馈创建时间。

## 数据与权限

接口为 `GET /api/app-feedback/v1/operation-records`；桌面同源代理为 `GET /api/assistant/app-feedback/v1/operation-records`。仅认证且有效的管理员/成员可读，复用现行 App 反馈可见性和 `SCOPE_FROM` 范围。它读取服务器现行独立处理库 `handling_events`，沿用生命周期撤销投影；不查询业务库 SQL、不暴露原始反馈正文，不运行同步或 AI，不修改数据或做迁移。MCP 不依赖 SQL 查询开关。人工反馈、源记录变更、AI 分类变更未纳入本次工具，历史未记录部分不能反推补全。

MCP 能力绑定登录主体和桌面门禁代次。退出、切换账号或服务器后，旧能力失效，操作前后均复核，旧请求结果不会流向新账号。新会话/重新启动测试程序会取得新能力。服务器未安装本次接口时返回需升级，不回退至本地副本。

## 验证

```powershell
python -B -m unittest tests.test_feedback_operation_mcp tests.test_account_sql_routing tools.test_feedback_test_overlay
node --test electron/feedback-mcp-registration.test.cjs electron/dsh-next-host-adapter.test.cjs electron/acp-dsh-web-model.test.cjs
python -B deploy/gateway-linux/feedback-operations-v1/test_package.py
```

测试全部使用合成账号与临时数据库。服务器升级采用 `deploy/gateway-linux/feedback-operations-v1/` 的增量包，保留配置和数据；生产在线联调须在服务器安装后完成。

## 仅更新 app-test

`tools/update_feedback_mcp_test.py` 只接受现有 `app-test`，保留正式 `app`。使用独立的 `app-test/resources/feedback-mcp-source`，同时替换测试 ASAR 内原生 Host 适配器与外置 ACP 模块；原 ASAR 和启动脚本先备份至项目外存储。两份现有测试 `.cmd` 启动入口都指向这份隔离源码和新的 `app-test/feedback-mcp-test-profile` 测试配置目录。新目录绑定本次源码和 Python，须重新登录；不复制原账号加密凭据，不改旧测试配置。须通过测试 `.cmd` 启动，直接运行 `Somnus.exe` 仍使用未重建的冻结后端。不要把此方式描述为重建安装包。

```powershell
python -B tools/update_feedback_mcp_test.py --source <已验收源码目录> --project D:\VVFLY\Somnus_Development --storage <项目外备份目录> --apply
```

更新收据位于 `app-test/resources/feedback-operation-mcp-receipt.json`，记录备份、源码路径、ASAR 与模块哈希。此脚本不启动或关闭用户程序，不更新正式版，不生成安装程序。
