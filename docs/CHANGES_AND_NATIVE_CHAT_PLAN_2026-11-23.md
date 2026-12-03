# 改动与方案汇总（2026-11-23）

> 面向：项目负责人
> 范围：本次页面改版、构建链路问题、桌面端协作改造方案
> 状态：历史改动记录；下述原始部署结论不代表当前客户端已经更新。2026-11-23 起按以下纠正后的客户端方案实施，实际完成与验证记录见文末。

## 需求纠正：目标是当前 Somnus 客户端

- 成员协作、成员选择、任务面板和相关页面设计必须在当前桌面客户端的 React 树中渲染，不能以旧 `page_design` Web 工作台、iframe 或独立 HTML 预览代替交付。
- 保留当前原生聊天、工作模式、模型选择、权限和插件插槽。旧 Web 的成员组件只作为交互参考，不再作为本次功能入口。
- 使用 session scoped 的原生聊天插槽取得实际会话 ID；不抓取 DOM，不根据字符串相似度猜会话，不直接修改维护中的 `vendor/dsh-next`。
- 原文“会话映射已存在，因此不需要改后端”的判断不成立：直接创建的原生会话未必经过 Somnus 调度，没有映射时需要明确、受本机权限保护的绑定流程。
- “添加成员”只保存会话名单，不等于多个 Agent 已运行。协作派发必须有真实执行接口、任务账本与错误反馈；普通原生输入和协作派发的作用须在客户端明确区分。
- `transport === 'acp'` 仅说明通道，不表示子任务产出；`group_turn_id` 也不能作为委派证据。没有明确任务产出标记的回复应正常显示，不能折叠全部 ACP 直聊。
- 构建必须先在隔离目录成功并校验产物，再替换资源；失败应保留旧资源，不能依赖人工从安装目录恢复。
- 先修改源码并验证，程序重建、安装包和发布是独立步骤。本次不以 Web 服务生效、旧预览可打开或源码测试通过宣称 `app/Somnus.exe` 已更新。

以下各节保留原始调查记录供对照；与本节冲突时，以本节为准。

---

## 一、结论速览

| 事项 | 状态 |
| --- | --- |
| 主页 / 文档页 / 工具页改版 | **已部署**（Web 工作台 `http://127.0.0.1:8765/` 生效） |
| 成员弹层 / 任务面板 / 收敛模式 B | **已部署**，同样在 Web 工作台生效 |
| 桌面端「对话」页 | **未生效**——它是 DSH 原生聊天，与上面不是同一套 UI |
| 构建链路问题 | 原有两项修复保留，新增失败回滚；默认压缩已在隔离目录成功，不能继续断言不可用 |
| 当前部署产物 | 未压缩，`assets` 合计 6.79 MB |
| `app.asar` | sha256 `166bda3e…`，本轮未变化（改动都在 Web 资源层） |

---

## 二、已完成的页面改动

### 2.1 三个页面（原生组件，桌面端可见）

| 文件 | 改动 |
| --- | --- |
| `desktop/dsh_next/client/LegacyHomeDashboard.tsx` | 主页重写：KPI 非对称栅格（主指标占两行、AHI 通栏）、环比 chip、迷你 sparkline、空态文案 |
| `page_design/frontend/src/dashboard/home-dashboard.css` | 主页样式重写 |
| `page_design/frontend/src/dashboard/HomeDashboard.tsx` | iframe/Web 版同步同结构 |
| `desktop/dsh_next/client/NativeDocumentLibrary.tsx` | 文档页改左树右表、面包屑、列表/网格、拖拽导入 |
| `desktop/dsh_next/client/native-documents.css` | 文档页样式 |
| `page_design/frontend/src/documents/documentLibraryBridge.ts` | `importFiles` 增加可选 `files` 参数（拖拽复用同一校验与 `/import`） |
| `desktop/dsh_next/client/NativeTools.tsx` | 工具页改卡片网格，只渲染真实 `manifest.tools` |
| `desktop/dsh_next/client/native-tools.css` | 工具卡样式 |

已按要求**移除**：数据质量卡、7 天汇总卡、设备在线状态卡、智能洞察卡，以及设计稿里不存在的「插件提供的工具」示意组。

### 2.2 会话协作三件套（Web 工作台生效）

| 文件 | 改动 |
| --- | --- |
| `chat/MemberPicker.tsx` + `memberPicker.css` + `memberPickerModel.mjs` | 新增成员选择弹层：搜索、分组（内置 / 已连接 ACP）、多选、计数按钮、空态引导；未就绪成员不显示 |
| `chat/ConversationAgents.tsx` | 原「添加 Agent」下拉改为打开 `MemberPicker` |
| `configuration/AgentActivityPanel.tsx` + `agentActivityPanel.css` | 新增总体进度卡；成员列表改横向 chips（含角色标签、状态点、重连） |
| `chat/MemberOutputCard.tsx` + `memberOutput.css` + `memberOutput.mjs` | 收敛模式 B：`transport === 'acp'` 的回复折叠为成员产出卡，默认折叠、可展开、卡片内 420px 滚动 |
| `chat/AIAssistant.tsx` | 消息渲染分流到折叠组；展开状态按消息 id 记忆 |
| `frontend/tests/chat-member-output.test.mjs` | 新增 6 个用例（分组、排序、耗时格式、候选过滤） |

**已纠正**：只在 `reply_meta.output_kind === 'task_output'` 且 `task_id` 为非空字符串时折叠。当前后端未产生该明确标记，历史消息与 ACP 直聊均按普通回复完整显示，不伪造任务来源。

---

## 三、构建链路问题清单

### 3.1 已修复

| # | 问题 | 根因 | 修复 |
| --- | --- | --- | --- |
| 1 | `ENOENT .../index.html`，构建必失败 | `makeEmbed()` 挂在 `closeBundle`，此时产物尚未写盘 | `build-manifest.mjs`：`closeBundle` → `writeBundle` |
| 2 | 第二次构建必报 `EEXIST` | `rebuild_next.py` 把中间产物 `app.asar` 留在缓存目录，`stage-next` 不允许覆盖 | `rebuild_next.py`：生成前 `archive.unlink(missing_ok=True)` |
| 3 | 压缩阶段 `Access is denied` | esbuild 写临时文件后删除被拒（脱离 Vite 直接调用也能复现） | `vite.config.ts`：新增 `SOMNUS_NO_MINIFY=1` 开关，跳过压缩与转译两趟 |

修复 1、2 已通过「连续两次重建成功」验证；修复 3 通过「完整 `--frontend` 流程跑通」验证。

### 3.2 历史环境问题与本次复验

- esbuild `0.24.2` 在本机压缩时无法删除 `%TEMP%\esbuild-*`。已排除：第三方杀软（无）、受控文件夹访问（关闭）、TEMP 权限（可写可删）。
- 已尝试无效：给 Defender 排除 `%TEMP%`；把 `TMP` 指到其他目录。
- 以上为此前排查记录，不足以证明当前仍然失败。本次默认 Vite/esbuild 压缩已在隔离输出目录连续成功两次；未升级依赖或更改系统安全设置。`SOMNUS_NO_MINIFY=1` 只保留为显式排障选项，不再要求默认开启。

### 3.3 事故与恢复

构建失败会先执行 `emptyOutDir`，导致 `page_design/web` 被清空。本次已从部署副本
`app/resources/backend/_internal/page_design/web` 完整恢复（8 个文件哈希比对一致）。
**已修复流程**：`scripts/publish-build.mjs` 先在外置临时目录构建，校验入口和全部 manifest 哈希，再替换资源。失败保留旧资源，替换失败回滚；回滚失败明确报告旧资源备份位置。`npm run build` 和 `rebuild_next.py --frontend` 均使用该入口，不再依赖人工恢复。（该入口曾以 `scripts/safe-build.mjs` 命名，回退时随协作功能一起被删除，现以 `publish-build.mjs` 恢复；部署侧也改为原子替换，不再向旧目录合并。）

### 3.4 现在怎么构建

```bat
cd /d D:\VVFLY\SomnusNext
python -B tools/rebuild_next.py --frontend
```

上面命令会更新本机程序，只在安排本机重建时运行；源码验证不需要运行。默认压缩已复验成功，若特定环境仍复现此前问题，再临时设置 `SOMNUS_NO_MINIFY=1` 并保留故障日志。

---

## 三·补：web 端协作 UI 已移除（2026-11-23 晚）

按用户要求，`page_design` 里的三套 web 协作 UI 已整体删除，不再随构建产出：

| 删除项 | 说明 |
| --- | --- |
| `chat/MemberPicker.tsx` + `memberPicker.css` + `memberPickerModel.mjs` | 成员选择弹层；`ConversationAgents` 的「添加 Agent」按钮随之移除，成员增删改为原有的成员下拉 |
| `configuration/AgentActivityPanel.tsx` + `agentActivityPanel.css` | 右栏任务面板；顶部「Agent 任务」开关一并移除，「工作区」开关保留 |
| `chat/MemberOutputCard.tsx` + `memberOutput.css` + `memberOutput.mjs` | 成员产出折叠卡；委派任务的输出改回普通消息渲染（Agent 名、状态、停止、审批信息本就在普通消息分支中） |
| `tests/chat-member-output.test.mjs`、`tests/activity-fixture.*` | 对应测试与开发夹具 |

连带清理：`AIAssistant.tsx` 的 import / state / `renderMemberOutputs` / `groupMemberOutputs` 入口 / `useAgentConnections`、`ConversationAgents.tsx` 的 `onOpenPicker`、`tests/assistant-ui.test.mjs` 的 mock 与断言、`docs/SOURCE_FILE_MOVES.json` 中两条迁移记录。验证：类型检查通过，前端测试 223 全过，`tools/source_checks.py` 通过，`rebuild_next.py --frontend` 正常压缩构建并部署。

群聊成员条（`ConversationAgents`）与发送目标选择（`ConversationRecipient`）保留，成员增删能力不受影响。

---

## 四、桌面端协作改造方案（B）

### 4.1 为什么桌面端没变

桌面端「对话」是 DSH 原生聊天（上游 `vendor/dsh-next` 的 `ui-chat`），而本次改的
`MemberPicker` / `AgentActivityPanel` / `MemberOutputCard` 都在 `page_design` 的 React 单页里。
桌面端只有「主页 / 文档 / 工具」是原生组件（已生效），「对话」没有走同一套代码。

### 4.2 数据通路（已核实可行）

| 能力 | 位置 |
| --- | --- |
| 会话成员读写 | `POST /api/assistant/conversations/{cid}/agent-members`（`ai_assistant/asgi.py:731`） |
| 任务账本 | `GET /conversations/{cid}/runtime-tasks`（`ai_assistant/asgi.py:384`） |
| 桌面端访问后端 | `window.somnusApi.request(path)`（`electron/dsh-somnus-preload.cjs`） |
| 会话 ID 映射 | `native_sessions(conversation_id, agent_id, session_id)` 与 `native_session_owners(runtime, session_id, conversation_id)` |

纠正：只有已经存在真实归属证据的原生会话才能这样反查。原生客户端直接新建的会话可能没有映射；需要独立的明确关联记录和本机专用接口，不能伪造 `native_session_owners` 或自动共享历史。成员保存之外，还须接通实际任务派发。

### 4.3 分两阶段

**阶段 1：成员条 + 右栏任务面板**
- 在原生聊天顶部插入成员条（chips + `＋ 添加`）
- 右侧插入任务面板（总体进度 / 成员状态 / 任务分组）
- 只读数据 + 新增 UI，不触碰消息渲染
- 交付：桌面端对话页能看到协作成员与任务进度

**阶段 2：消息折叠（收敛模式 B）**
- 改原生聊天的消息渲染，把 ACP 回复折叠为成员产出卡
- 先做最小验证（能拦住 ACP 消息、能展开还原），验证通过再整体实现
- 若拦不住，阶段 1 的成果仍然成立

### 4.4 风险

1. 优先通过现有原生聊天 slot 注册 React 界面，不直接修改维护中的 `vendor/dsh-next`；构建适配层仍需在上游升级后回归
2. 使用 session scoped slot 提供的会话与目录信息，禁止通过 DOM 抓取猜测当前会话
3. 阶段 2 改动消息渲染，是最容易出问题的一块，必须带「消息不丢失、可还原」的验收

### 4.5 验收标准

- 桌面端对话页：成员条显示当前会话成员与状态；点击 `＋ 添加` 打开与 Web 版一致的弹层
- 任务面板：总体进度、成员状态、三组任务与 `runtime-tasks` 一致；`offline` 时不显示假进度
- 折叠（阶段 2）：ACP 回复进入卡片、可展开还原、原始内容不丢失、展开状态可记忆
- 桌面端与 Web 工作台行为一致，不出现两套口径

---

## 五、本次源码实现与交付边界

已按负责人要求启动当前客户端改造，不再将上述方案留作待决定项。

| 位置 | 职责 |
| --- | --- |
| `desktop/dsh_next/client/NativeCollaboration.tsx` | 当前聊天顶部的 React 协作入口、成员选择与任务侧栏 |
| `desktop/dsh_next/client/native-collaboration.css` | 使用当前客户端主题 token 的界面样式 |
| `desktop/dsh_next/client/native-collaboration.mjs` | 原生会话关联、成员、真实任务派发和轮询控制器 |
| `desktop/dsh_next/client/somnus-workbench.tsx` | 在当前客户端注册协作 slot |
| `ai_assistant/native_chat.py` 与 `ai_assistant/asgi.py` | 本机原生专用会话关联接口与项目目录核验 |
| `electron/dsh-config-bridge.cjs`、`acp-ipc.cjs`、`dsh-somnus-preload.cjs` | 复用既有 ACP 执行、批准、取消和结果保存，向客户端提供窄接口 |
| `desktop/dsh_next/host/standalone-main.mjs` | 为当前客户端启用协作宿主能力 |
| `page_design/frontend/scripts/publish-build.mjs` | 既有资源构建的事务保护；不作为新客户端页面入口 |

### 操作与边界

- 在原生会话顶部或空白会话的操作区打开“协作”，选择与当前会话目录一致的已授权项目后启用；原生会话需要先选择有效工作区目录。
- 关联表 `native_chat_links` 仅表达协作关系，不伪造 `native_session_owners` 的历史归属证据。新关联默认只读，不自动复制原生聊天历史。
- 仅允许添加验证就绪的 ACP 成员。普通原生输入框保持当前 Agent；协作任务从侧栏显式派发，通过既有真实执行器运行，任务状态来自后端账本。
- 接收者可选择单一成员或全部就绪成员，后者为独立回合并行执行。不会自动分工；多人开发时应在任务中明确文件责任，避免覆盖。
- 新面板可显式选择只读、修改前确认或已授权工作区直接修改；默认只读，任务进行中禁止切换，不提供自动完全访问。该权限与主会话工作模式分别生效。
- 产出在任务条目内按明确任务关联查看完整内容，不修改或吞掉原生消息。尚未实现自动主 Agent 调度、自动结果汇总，也不宣称完整原生历史已共享。
- 未更改维护中的上游源码、用户数据或安装目录。本次源码修改不等于已部署到 `app/Somnus.exe`。
- 当前环境拒绝写入 `.somnus-git/FETCH_HEAD`，无法 fetch、创建任务分支或提交 PR。现有未提交改动保留，未直接提交或推送 main。

### 验证记录

- 默认 Vite/esbuild 压缩在隔离输出目录两次构建成功，未改 `page_design/web` 或安装资源。
- 安全构建与 manifest 测试：5 通过，1 因环境禁止创建 junction 而跳过。
- ACP 产出语义测试：7 通过，ACP 直聊、历史缺标记与并行用户回复均不误折叠。
- 原生 UI 及源码 overlay 测试：19 通过；真实模型调用与更新后安装程序的人工点击验收尚未执行。
- 最终 `python -B tools/source_checks.py --native` 通过：Python 语法与布局、固定上游验证、13 项后端/存储测试、5 项宿主桥接测试、18 项源码构建测试、两套 TypeScript 检查、238 项前端测试和 11 项原生 UI 测试通过。源码 symlink 与前端 junction 两项因当前环境禁止创建链接而跳过。
- 额外回归：ACP 群聊、就绪与权限 6 项、任务执行与工作区隔离 12 项、既有群聊/子会话/任务 API 三组均通过。均使用隔离测试数据，没有实际向模型派发用户项目任务。
- `git diff --check` 无错误；`app/resources/app.asar` 大小与修改时间保持本次任务开始时的值，未执行本机部署或生成安装包。

## 六、后续授权的本机客户端交付（2026-11-23）

负责人随后明确要求提供新客户端，已更新 `app/resources`，原启动入口 `启动 SomnusNext.cmd` 与 `app/Somnus.exe` 保持不变。执行文件及上游运行时复用当前可运行版本，不生成安装包或发布 Release。

- 新客户端包含原生 React 成员协作、首次明确授权当前目录、单成员/全员并行任务、审批与停止、完整产出及权限选择。
- 首次授权流程经实际冻结后端验证：未授权创建拒绝、原生目录授权成功、项目创建成功、只读绑定成功，重复绑定及不同会话/目录隔离符合预期。
- 修复本机 POST 桥接标记，严格验证所属主窗口、主 frame 和页面来源；不放宽后端鉴权。对应实际 handler 测试 2 项通过。
- 构建过程中修复 SQLite 只读 URI 对特殊路径的编码，12 项 SQL 测试通过；固定依赖 `sqlglot==30.31.0` 安装在项目专属构建缓存，未修改系统包。
- 最新平台门禁六组全部通过。此次是当前客户端二进制基座加 Somnus 源码增量更新，未完成上游全量重编。旧源码构建记录与实际资源不一致，已归档为历史记录；新记录明确标记来源与限制。
- 仅替换已验证的 ASAR、自有宿主模块和后端，保留现有 Medium 完整性执行文件、运行时、用户 Agent 资源、文档及用户配置。安装后 ASAR/后端校验和与候选一致，执行文件与备份一致。
- 旧版完整备份：`.source-build-cache/delivery/20261123-native-collaboration/backup-before-update`；资源级回滚材料与完整验收/构建/部署报告在同一交付目录。
- 工具沙箱内图形启动仍以 `0x80000003` 退出，未获得 renderer；正常桌面窗口点击验收尚未完成。未使用 `--no-sandbox`、未更改 Windows 安全设置，也未发送真实模型任务。

当前 ASAR SHA-256：`5a3a9d6185f4350ec4148264c704c069dcee2a6066063fc4cbee3e3b114c2412`。
