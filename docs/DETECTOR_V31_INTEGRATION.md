# Detector_v31 融入 Somnus 设计方案

> 对象：`D:\VVFLY\analyze_test_data_csv\Detector_v31_release`（YA70 工程波形检测台 V31）
> 目标：让 Somnus 工作台能直接使用这套检测能力，并最终与现有 `patient_flow_v4` 形成可对比的双引擎。
> 定位不变：输出是工程波形证据，不是临床诊断，不用于计算或替代临床 AHI。

---

## 1. 事实对照（设计依据）

| 维度 | Somnus 现有 `patient_flow_v4` | Detector V31 |
|---|---|---|
| 入口 | `event_detection/viewer.py` 的 `/api/analyze` | `run_cli.py <csv> --mode light\|fast\|deep` |
| 版本标识 | `VERSION = 'patient-flow-v4-experimental-v2'` | 轻量修订 16 / 快速深度修订 14 |
| 依赖 | numpy / pandas（已随 SomnusBackend 打包） | numpy / pandas / **matplotlib（仅 `--plot`）** |
| GUI | 无（网页波形页） | Tkinter 工作台（`workbench.py`、`start_workbench.py`） |
| 判定政策 | 自适应基线 + 候选事件 | 准入漏斗（严格 >10s）+ 二态保留/排除 |
| 结果形态 | 事件数组 + 证据，写入 `event_store` | 审核目录：`comparison.html`、`reviewed_events.csv`、`review_audit.json`、`candidate_duration_screen.csv` |
| 模型 | 不用 | 轻量不用；快速/深度可调 DeepSeek 取证 |
| 密钥 | `.env` | `api_key.txt`（明文） |

**关键结论**：CLI 路径（`run_cli.py`）的 import 里没有 tkinter、没有 matplotlib，与 Somnus PyInstaller 的 `excludes=['matplotlib','tkinter',...]` 兼容。这决定了接入可以走"子进程 + 目录产物"，不必改造它的引擎代码。

---

## 2. 总体方案：两阶段

```
阶段一（侧车）                         阶段二（引擎化）
┌──────────────┐                     ┌──────────────────────────────┐
│ Somnus 工具页 │                     │ 波形页 / 检测入口             │
│ 「专家检测」卡│                     │ engine=patient_flow_v4|expert│
└──────┬───────┘                     └──────────────┬───────────────┘
       │ 子进程                                        │ 统一 API
       ▼                                              ▼
 Detector run_cli.py                        event_detection/expert_adapter.py
       │                                              │
       ▼                                              ▼
 审核目录（HTML/CSV/JSON）                     event_store（scans 记录 engine+revision）
```

**为什么不一步到位**：阶段一能在一两天内暴露真实环境问题（路径、长路径、编码、密钥、超时），这些问题在阶段二修代价更高。

**为什么不替换**：`patient_flow_v4` 的历史批次、指纹、证据链已存在；替换会让历史结果不可比。双引擎才能做对比评估。

---

## 3. 阶段一：侧车插件（1–2 天）

### 3.1 形态

新建工具插件 `plugins-ui/tools/expert-detector/`（与 sql-query / deep-analysis / waveform 同构）：

```
plugins-ui/tools/expert-detector/
  package.json          kind: 'tool'，卡片 id 'expert'，order 4
  cordis.patch.yml      - insert: …
  build.mjs             同其它工具插件
  src/entry.tsx         注册 main 面板 plugin-tool-expert + 卡片
  dist/client.js
```

### 3.2 运行契约

由 **Somnus 后端** 启动子进程（不在渲染层直接 spawn），接口：

```
POST /api/expert/runs          { file_id | csv_path, mode: 'light'|'fast'|'deep' }
                               → { run_id, status: 'running' }
GET  /api/expert/runs/{id}     → { status, stage, requests, tokens, output_dir, error? }
POST /api/expert/runs/{id}/cancel
GET  /api/expert/runs/{id}/report      → comparison.html（静态代理，避免 file:// 被拦）
GET  /api/expert/runs/{id}/events      → 解析后的统一事件数组（见 §4.2）
```

约束：

- 产物目录固定在 `SomnusNext-Storage/artifacts/expert-runs/<run_id>/`
- 同一 CSV + 同模式 + 同修订号 → 命中已有 run，直接复用（复用 `review_queue.json` 判定）
- 超时与中断：沿用 Detector 的 `--resume` 语义，中断不伪装完成
- 密钥：**不读 `api_key.txt`**，由后端以环境变量传入（见 §5）

### 3.3 前端

- 卡片「专家检测」：选 CSV（来自文档插件的个人文档 / 本地文件）、选模式、开始
- 进度：阶段名 + 请求次数 + 耗时（Detector 的 `usage_*.json` 有逐次记录）
- 结果：内嵌 `comparison.html`（同源代理），附「打开事件表」「导出审核目录」

### 3.4 阶段一不做

- 不写 `event_store`（结果只存在审核目录）
- 不做与 `patient_flow_v4` 的对比
- 不支持批量

---

## 4. 阶段二：引擎化（1–2 周）

### 4.1 适配层

新增 `event_detection/expert_adapter.py`（**不改 Detector 源码**，只调用）：

```python
# 契约（伪代码）
def run(csv_path, mode='light', *, api_key=None, timeout=1800) -> EngineResult:
    """调用 Detector run_cli.py，返回统一结构；失败抛 ExpertError(code)。"""
```

输出结构（与 Somnus 事件对齐）：

```json
{
  "engine": "expert_v31",
  "revision": "light-16",
  "source_sha256": "…",
  "recording_end_s": 600.0,
  "summary": {
    "admission_checked": 181, "admission_passed": 27,
    "events": 27, "device_associated": 24,
    "gaps": 4, "excluded": 0,
    "reliability": {"high": 4, "medium": 8, "review": 15},
    "effective_hours": 3.83, "density_per_hour": 7.05
  },
  "events": [
    {
      "id": "…", "type": "reduced", "start_s": 40.0, "end_s": 58.0,
      "duration_s": 18.0, "duration_class": "complete", "cause": "device_associated",
      "verdict": "accepted", "counted": true,
      "evidence": { "pressure_command": "…", "flow_reference_amplitude": 0.42,
                    "max_leak": 12.3, "decision_source": "local|model" },
      "reason": "…"
    }
  ]
}
```

### 4.2 字段映射（Detector → Somnus）

| Detector (`EVENT_FIELDS`) | Somnus 事件字段 | 说明 |
|---|---|---|
| `candidate_id` / `source_candidate_id` | `id` | 保留来源可追溯 |
| `type` | `type` | `reduced` / 近乎消失 |
| `start_s` / `end_s` / `duration_s` | 同名 | 秒；录制起点为零 |
| `duration_class` | `meta.duration_class` | `complete`/`short`/`truncated` |
| `cause` | `meta.cause` | `unknown`/`device_associated` |
| `status` / `event_status` / `is_main_count` | `accepted` + `meta.counted` | **只有 `is_main_count=true` 才是正式事件** |
| `decision_source` | `meta.decision_source` | 本地规则 / 模型 |
| `reason` | `meta.reason` | 排除原因不得丢弃 |
| 其余证据字段 | `evidence` 原样保存 | 不裁剪，便于复核 |

**边界必须保留**：`short` 与 `truncated` 不计事件；`rejected` 不等于"波形正常"。

### 4.3 版本与指纹治理（关键）

Somnus 的 `scan_fingerprint(start, end, settings)` 已包含 `settings['version']`。接入时：

```
version = 'expert-v31-light-16'   /   'expert-v31-fast-14'
```

- 与 `patient-flow-v4-experimental-v2` **永不混用**
- `scan_info` 记录 `engine` 字段（新增列，向后兼容：旧行为 null）
- 同一文件两个引擎 = 两条独立扫描记录，互不覆盖
- Detector 提示词或政策变更 → 修订号变化 → 新目录（沿用其"新政策新目录"原则）

### 4.4 API 与前端

```
POST /api/analyze   { …, engine: 'patient_flow_v4' | 'expert_v31_light' | 'expert_v31_deep' }
```

- 波形页顶部加引擎选择（默认保持现状，不改变老用户行为）
- 同一文件存在多引擎结果时，提供「并排对比」：事件数、时长分类、设备相关比例、可靠性分级
- 导出：Detector 的 `reviewed_events.csv` 与 Somnus 统一事件表都保留，标注来源引擎

---

## 5. 密钥与安全

| 项 | 要求 |
|---|---|
| `api_key.txt` | **不复制进 Somnus**；交接文档已警告，本次同样遵守 |
| 运行时传递 | 后端以环境变量 `EXPERT_API_KEY` 传给子进程；未配置时只允许 `light`（可完全离线） |
| 日志 | 不得写入密钥；`usage_*.json` 已含 token 数，可复用做计费提示 |
| 计费提示 | 快速/深度会调模型，界面必须显示"本次将产生模型调用" |
| 目录 | 审核目录在 Storage 下，不进 git，不随包分发 |

---

## 6. 依赖与打包

| 依赖 | 结论 |
|---|---|
| numpy / pandas | Somnus 已打包，直接用 |
| matplotlib | **仅 `--plot` 需要**；Somnus 打包排除它 → 不支持 `--plot`，报告用它的 HTML |
| Tkinter | 不搬（`workbench.py`、`start_workbench.py` 不进入集成范围） |
| Detector 源码 | 以**只读副本**方式纳入（如 `event_detection/expert_v31/`），带 `SOURCE.json` 记录来源路径、拉取时间、修订号 |

升级流程：更新副本 → 跑其自带 `tests/` → 对比同一批 CSV 的 `review_audit.json` 是否与旧版一致或差异可解释 → bump 修订号。

---

## 7. 验收标准

**阶段一**

1. 工具页出现「专家检测」卡片，能选 CSV 并跑完 `light`
2. 进度可见（阶段/请求数/耗时），可取消
3. 结果内嵌展示 `comparison.html`，能导出审核目录
4. 相同 CSV 重跑命中已有 run，不重复计算
5. 未配置密钥时 `light` 可离线完成；`fast/deep` 明确拒绝并提示

**阶段二**

1. 同一 CSV 两种引擎都能出结果，互不覆盖
2. `scan_fingerprint` 含引擎版本，历史批次不受影响
3. 波形页可切换引擎，事件表字段完整（`duration_class`/`cause`/`reason` 不丢）
4. 并排对比页能看出两个引擎的事件数、分类、设备相关比例差异
5. 关闭 Somnus 后重开，历史 expert 扫描仍可查看

---

## 8. 风险与对策

| 风险 | 对策 |
|---|---|
| 长路径/中文路径导致审核目录写入失败 | 统一用 `artifacts/expert-runs/<uuid>`，浅路径 |
| 模型调用产生费用且不可控 | 默认 `light`；`fast/deep` 需显式勾选并显示预估 |
| 两套判定政策被混为一谈 | UI 明确标注引擎与修订号；对比页不做"谁对"的结论 |
| Detector 升级破坏接口 | 只依赖 `reviewed_events.csv` / `review_audit.json` 的稳定字段，加解析测试 |
| 打包体积增长 | 只纳入 `engine/` + `run_cli.py` 依赖的最小集合，不含 prompts 之外的多余资源 |
| `comparison.html` 里引用本地资源被拦 | 由后端同源代理整个审核目录，不用 `file://` |

---

## 9. 工期

| 阶段 | 内容 | 参考 |
|---|---|---|
| 阶段一 | 插件壳 + 后端子进程封装 + 报告代理 + 进度 | 1–2 天 |
| 阶段二·A | 适配层 + 字段映射 + 解析测试 | 3–4 天 |
| 阶段二·B | API/存储（engine 维度）+ 指纹版本 | 2–3 天 |
| 阶段二·C | 前端引擎切换 + 并排对比 + 导出 | 3–4 天 |
| 收尾 | 文档、口径说明、回归 | 1–2 天 |

---

## 10. 明确不做

- 不搬 Tkinter 工作台（Somnus 提供界面）
- 不用 Detector 替换 `patient_flow_v4`
- 不计算或输出临床 AHI / 低通气指数
- 不在第一阶段就写 `event_store`（避免半成品数据污染历史）
- 不把 `api_key.txt`、`__pycache__`、`_backup_before_v7_*` 纳入副本
