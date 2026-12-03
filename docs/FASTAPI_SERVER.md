# FastAPI 统一服务

统一入口 `launcher.py` 提供 FastAPI 工作台、AI 会话以及 Detector V31 的 `/api/expert/runs` 接口。桌面用户从 Somnus 工具中打开“波形分析（Detector）”。`/docs` 和 `/openapi.json` 列出当前运行接口。

## 本机启动

安装 `requirements.txt` 后，原来的“启动 AI Agent”启动文件仍可使用。命令行兼容已有选项：

```powershell
python launcher.py --no-browser --port 8765 --data-dir ./data
```

桌面插件由用户明确选择 CSV，再把原始字节提交检测。启动器兼容旧位置参数，传入路径不会创建检测任务。默认绑定本机地址，聊天继续使用既有配置与数据库。

## 服务器进程

Linux / 容器可使用下面的应用工厂，数据目录应挂载到持久卷：

```sh
export AI_AGENT_DATA_DIR=/srv/ya70/data
export WEB_CONCURRENCY=1
uvicorn server.app:create_app --factory --host 127.0.0.1 --port 8765 --workers 1
```

也可以使用 `python launcher.py --no-browser --host 127.0.0.1 --port 8765 --data-dir /srv/ya70/data --session-mode isolated`。直接使用应用工厂默认 `isolated`；启动器非 loopback 地址默认 `isolated`，拒绝在非本机地址启用 `shared`。环境变量 `AI_AGENT_SESSION_MODE` 可显式选择，两种方式都会在健康响应中说明。服务没有增加宽松 CORS，浏览器跨站写入会返回 403；这不是登录认证。

**本轮交付的是服务器服务框架迁移，不是可直接暴露到公网的账号系统。** 对外上线还需统一登录、账号授权、会话所有者和记录访问控制。`shared` 保留原本机共享历史；`isolated` 为每个随机 HttpOnly 浏览器上下文使用 `assistant_sessions/` 中的独立聊天库，不会读取或删除原 `assistant.sqlite3`。同浏览器 Cookie 保留后可恢复该上下文；丢失 Cookie 不等于删除旧库，但没有账号恢复机制。这个浏览器隔离不能替代多人账号权限。

## Detector 任务与单 worker

检测任务注册表位于当前服务进程，运行一个 Uvicorn worker。提交和轮询共用同源服务；检测由外部 Detector V31 运行，完成的报告位于数据目录的 `expert-runs/<任务ID>`。正式事件读取发布目录的 `reviewed_events.csv`。

旧浏览器页面 `/events` 与 `/index.html` 返回 HTTP 410。旧波形接口、研究批处理程序和呼吸检测 MCP 已退役。原始录制、历史批次、人工标注和 Detector 正式报告保存在原位置。

旧模块、批处理入口和专有回归可按原文件路径从本机 Git 提交 `dda484519cb97d84cdd2884ccbb7fe3b3a19e308` 读取。退役时的源码快照为 `legacy-source-20261201.zip`，SHA-256 为 `a3b8bdce9d26030338ed3218b1c308c0a3d79c797dbba72daa9d669c49da6fb0`。

## 独立深度分析试用

`/api/deep-analysis/*` 为新增独立 **DashScope 试用 / DeepAnalyze 协议兼容** 模块，普通 `/api/assistant/*` 不变。深度分析使用独立 `DEEP_ANALYSIS_*` 配置与 `data/deep_analysis/`，不回退到普通聊天密钥或聊天上下文；真实 DeepAnalyze 8B 未在此服务部署。模型与 Docker 缺任一条件时，状态明确为不可执行，不自动安装 Docker、拉镜像或在宿主运行生成代码。具体配置与执行资源限制见 [模块说明](../deep_analysis/README.md)。

`isolated` 下深度分析和聊天共享一个随机 HttpOnly 浏览器身份，但文件、任务、产物仍按 owner 校验并独立保存，不把分析输入加入普通聊天。身份标记保存在 `data/browser_sessions/`；单独访问深度分析无需创建聊天库。`shared` 仍仅本机使用，所有客户端为 `local_shared`。Cookie 不是账号授权，不得据此直接开放公网。关闭服务会通知未结束的深度分析任务取消；底层模型在途请求仍以配置超时为界退出。

## 日报接入边界

这次没有数据库类型、表结构或正式日报接口，`/api/workbench?source=live` 继续返回未连接和未知值；不会自动下载或执行用户提供的脚本，也不会内置其中的登录凭据。下一步在后台接入 YA70 每日明细，按 `userid + record_date` 保存、汇总，再调用现有分析工具计算波形缺失率。首页读取保存的结果，保持业务数据与 CSV 质量结果分层。

## 验证与兼容

测试依赖见 `requirements-test.txt`。重点运行：

```sh
python -m unittest discover -s tests -p 'test_fastapi*.py' -v
```

运行 `python -m unittest discover -s tests -p test_expert_run_progress.py` 验证外部 CLI 启动、进度和正式结果，使用 `python tests/fastapi_server_smoke.py` 验证服务入口。

本机 Windows 程序使用 `app/` 内的已冻结后端。
