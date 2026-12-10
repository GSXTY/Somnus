# App 反馈中文摘要与服务器展示标记

zh3 使用跨 Python 版本稳定的 AST JSON 契约（version 2），不再把不同版本 `ast.dump` 的空字段表示当作代码差异。源码方法、依赖和补丁使用同一序列化器；非空的真实代码变化仍拒绝。配置检查兼容正式模板通过 `python -m data_gateway --config ...` 自行读取私有配置的方式，仍严格验证实际命令和精确配置路径，不要求修改服务或环境文件。业务实现与前两版保持一致。

这是本次独立增量升级包。它仅修改已安装 App pipeline 的相关方法/常量，保留原人工反馈、撤销、删除、处理记录和其他网关功能。原文、原始分析和人工复核保持不变；语言、同用户同完整原文的重复提示由服务器生成，已取消内部账号功能。

新 AI 分析要求中文标题和摘要，证据引用仍复制原文。已有有效外文 AI 摘要经服务器独立翻译队列补译，中文展示绑定当前结果和原文版本；旧分析不会被覆写。中文夹杂 App/型号不重复翻译，日文假名等其他文字会进入候选；仅汉字的跨语言文本无法可靠区分。失败或未就绪时不会把原文或旧摘要伪装为已译中文。

## 上传后执行

把本包上传至 `/opt/somnus-gateway`，不要覆盖旧版本目录：

```sh
cd /opt/somnus-gateway
unzip somnus-app-feedback-display-zh-20261210-zh3.zip -d app-feedback-display-zh-20261210-zh3
sudo python3 -B app-feedback-display-zh-20261210-zh3/upgrade.py
```

确认最后返回 `check: true` 后执行：

```sh
sudo python3 -B app-feedback-display-zh-20261210-zh3/upgrade.py --apply
sudo python3 -B app-feedback-display-zh-20261210-zh3/upgrade.py --status
```

默认检查和 `--check` 都不调用模型、不建翻译数据库、不修改运行代码或真实记录。检查会验证实际 systemd 工作目录、解释器、服务身份、私有环境及原数据库选择、schema 和既有源码接口。已有 R12 与 main 的文本表示差异通过 AST 语义校验兼容；未知修改明确拒绝，不能靠反复执行绕过。非默认部署可传经本机管理员确认的绝对 `--facts /path/to/facts.json`，升级器仍验证实际服务。

应用过程先停原 timer 并最多等待 75 秒让已有付费工作正常结束，绝不杀掉模型请求。备份源文件、私有配置与账户/人工反馈/pipeline/处理记录/已有翻译数据库后，停止网关并原子替换本次源文件，按原权限与所有者写入，验证 TLS 健康。失败时回滚源码，恢复原 timer 状态。SQLite 备份用于灾备，常规回滚不恢复旧数据库，以免抹掉期间新增反馈、处理记录或模型调用证据。不会改 nginx、systemd 配置、证书、业务 MySQL 或模型配置。

## 首次小批验证

`--apply` 不批准翻译额度、不自动补跑全部历史数据。安装通过后，可运行一次：

```sh
sudo python3 -B app-feedback-display-zh-20261210-zh3/upgrade.py --pilot
sudo python3 -B app-feedback-display-zh-20261210-zh3/upgrade.py --status
```

该动作明确批准一条历史摘要的付费验证，使用服务器现有统一 AI profile。额度是持久的绝对总上限 1，重复执行不会增加额度；忙碌、冷却时可留在已批准队列，由原 timer 后续处理。不确定的付费结果进入待复核，不自动重复调用。状态只显示安全计数，不输出用户编号、摘要正文、密钥或服务商地址。成功一条不代表全部历史摘要已补译，扩大预算是后续明确操作。

翻译数据库由服务身份在显式入队时创建，默认路径为原 pipeline 文件同目录的 `<pipeline文件名去扩展名>.display-zh.sqlite3`，权限由服务器模块按私有存储规则维护。GET 永远只读。

## 回滚

应用成功会返回真实备份目录。需要回滚时复制该返回值：

```sh
sudo python3 -B app-feedback-display-zh-20261210-zh3/upgrade.py --rollback /opt/somnus-gateway/backups/<本次返回的备份目录名>
```

回滚先确认目标未被其他升级修改，再恢复本次源文件；保留所有数据库和翻译调用证据。不得用旧数据库文件覆盖当前记录。

截至 2026-12-10，用户提供的服务器输出已确认 zh3 `applied: true`、网关与定时任务 active，以及一次 `translated: 1` 的补译试运行。这是用户执行后的验证，不代表自动化环境直接访问过生产服务；历史摘要尚未全量补译，客户端完整人工验收仍待完成。

## 从仓库重建升级包

生成器只读取显式提供的基线和本仓库源码，不依赖开发机器的 `storage`、私有配置或历史 ZIP。基线应是本次变更前经过审阅的源码提交；实际安装仍由升级器现场验证。可在已获取完整 Git 历史的仓库根目录运行：

```sh
git worktree add --detach /tmp/somnus-display-baseline 1b9f5415eb84323ff3806a51c2c736e6266db0ee
python -B deploy/gateway-linux/app-feedback-display-zh/prepare.py --baseline-root /tmp/somnus-display-baseline --source-root "$PWD" --output /tmp/somnus-display-zh3-build
```

输出目录必须不存在。独立源码测试可在本目录运行 `python -B -m unittest test_package`。跨版本回归模拟空字段差异及非空语义变化；本机未运行真实的服务器 Python 解释器，现场默认检查仍是部署前的必要步骤。
