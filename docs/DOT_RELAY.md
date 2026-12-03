# 可选 Somnus Dot 中继实验

`dot_relay/` 是独立实验服务，不属于业务网关、登录服务或默认桌面启动链。桌面只能转发用户明确派发的内容；成功的合成测试不表示已接通真实 ChatGPT Dot。

## 本机合成验证

从源码根目录运行，使用源码外的新测试目录：

```sh
python -m dot_relay --local-dev --public-url http://127.0.0.1:8893 --port 8893 --database /absolute/external/dot-relay-test/relay.sqlite3
python -B -m unittest dot_relay.test_relay
```

数据库目录仅当前测试用户可读写；不要复用账号、业务或聊天数据库。回环地址不能被 ChatGPT 云端访问。不要为了试验而更改已安装的个人 profile 或关闭登录门禁。

## 托管服务

正式验证需要稳定 HTTPS 域名、独立进程用户、反向代理、私有 SQLite 目录及可用的 ChatGPT 扩展。以公开 HTTPS 源作为 `--public-url` 并去掉 `--local-dev`；代理保留 `/api/`、`/mcp`、`/oauth/` 和 OAuth 发现端点。证书应受信任，不关闭验证。具体服务参数以 `python -m dot_relay --help` 为准。

桌面配置由 `electron/acp-dot-relay-client.cjs` 从当前实际 profile 的 `somnus-dot-relay.json` 或显式测试环境读取，不能把旧 RespiratoryViewer 路径当作当前 Next 默认值。通过独立开发 profile 验证配对；不要在教程里写入真实安装链接、令牌或个人配置。

中继持有明确派发的任务正文；事件只含任务标识与通用摘要。Dot 按授权取正文并提交结果。完成、过期或派发失败后清除正文；结果清理与权限边界以源码和测试为准。部署前仍需真实 OAuth、事件订阅、取消、重连和保留策略验收，不把端到端能力描述为已上线。
