# 服务器反馈 AI：升级与配置

升级代码后，原有账号、反馈、数据库和证书保持原样。AI 默认关闭；需要你自己的服务商 API Key，产生的调用费用由服务商收取。是否接通真实服务商需在目标服务器单独验收；源码测试不发真实付费请求。

## 1. 在你的电脑上传

把收到的反馈 AI 升级 ZIP 上传到服务器的 `/opt/somnus-gateway/`。不要把 API Key 发到聊天窗口，也不要上传个人模型配置。

## 2. 在 ECS 终端升级代码

将下面的 ZIP 文件名替换为实际上传的文件名。在 ECS 终端执行，不是在你的 Windows PowerShell 中执行：

```sh
cd /opt/somnus-gateway
unzip somnus-feedback-ai-upgrade.zip -d feedback-ai-upgrade
sudo python3 feedback-ai-upgrade/upgrade_feedback_ai.py
```

升级器会核对文件、备份旧代码、检查导入并重启现有服务。失败会恢复原代码。它不修改原有 `.env`、账号库、反馈库、数据表白名单或证书，也不会自动发送付费 AI 请求。

## 3. 在 ECS 终端配置服务商

先查看服务以什么用户运行：

```sh
sudo systemctl show somnus-gateway.service -p User -p Group -p ExecStart -p EnvironmentFiles
```

现有标准部署的 `User=somnus-gateway`，下面命令按这个用户配置。若实际用户不同，请把命令中的用户名换成实际用户；若 `User=` 为空则为 root。不能把密钥文件改成所有人可读。

首次配置真实服务商时运行：

```sh
sudo install -d -m 700 -o somnus-gateway -g somnus-gateway /etc/somnus-gateway/feedback-ai
cd /opt/somnus-gateway/app
sudo -u somnus-gateway /opt/somnus-gateway/venv/bin/python -m tools.configure_feedback_ai --config /etc/somnus-gateway/feedback-ai/config.json
```

按提示依次输入：配置编号、显示名称、服务商的兼容接口地址、模型编号、API Key、是否支持图片。Key 输入时不会显示。输入多个配置后，配置编号留空并回车结束。只有明确支持 OpenAI-compatible Chat Completions 的接口适用；不要把普通网站地址填进去。

如果配置文件已经存在，工具会拒绝覆盖；用服务器上的安全编辑器修改现有文件，再运行下面的检查命令。检查只校验本地格式，不发 AI 请求：

```sh
sudo -u somnus-gateway /opt/somnus-gateway/venv/bin/python -m tools.configure_feedback_ai --config /etc/somnus-gateway/feedback-ai/config.json --check
```

打开前面 `EnvironmentFiles` 显示的现有私有环境配置文件，只追加两行，保留原有全部内容：

```dotenv
DATA_AGENT_GATEWAY_FEEDBACK_AI_CONFIG=/etc/somnus-gateway/feedback-ai/config.json
DATA_AGENT_GATEWAY_FEEDBACK_AI_STATE=/var/lib/somnus-gateway/feedback-ai-state.json
```

然后重启：

```sh
sudo systemctl restart somnus-gateway.service
sudo systemctl is-active somnus-gateway.service
```

## 4. 调整图片草稿的代理限制

升级器会为已知标准部署自动加入三个 AI 精确路由，其中只有 `/api/feedback/ai/draft` 允许 12MiB 和 150 秒超时，保留原有 TLS 证书验证配置。它会先 `nginx -t` 成功才重载，失败会回滚。若你的 Nginx 配置与标准版不同，升级器会安全拒绝，需要按同包 `FEEDBACK_AI.md` 手工核对；不要关闭证书校验。

## 5. 在 Somnus 选择与使用

管理员登录后，进入 **反馈列表 → 新建反馈 → AI 管理员设置**，选择刚配置的服务商/模型。这个选择对团队全员生效；普通成员看不到服务商密钥。

成员导入原文或图片后，主动点击 AI 整理。AI 返回的是草稿，需要核对公开标题、摘要和分类，最后再提交反馈。点击 AI 整理本身不会创建反馈；失败也不会自动重试。原始记录和图片仍按原有权限限制查看。

如果只完成代码升级、尚未配置服务商，AI 显示未启用是正常状态，原有手动反馈继续可用。
