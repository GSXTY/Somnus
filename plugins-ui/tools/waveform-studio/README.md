# 波形查看器（新版）

内置「工具」页里的一张卡片由本插件提供。**与既有「波形分析」插件并存，互不影响**：
本插件自带页面实现，不嵌入内置 `/events` 页面，也不修改 `event_detection/**`。

- 包名：`@local/somnus-tool-waveform-studio`
- 面板 key：`plugin-tool-waveform-studio`
- 卡片：波形查看器（新版）· 本机文件 · order 4
- 标记：`package.json` 里 `dsh.somnus.kind = "tool"`

## 做什么

1. **手动导入 CSV**（点按钮或拖入窗口）
2. 自动读取波形并在画布上绘制
3. 点「开始筛查」生成候选事件，画布上以虚线框标出
4. 点事件 → 右侧显示它的时间、检测设置与原始证据字段

## 接口（全部走 `window.somnusApi` 桥，不直接跨源 fetch）

| 接口 | 用途 |
|---|---|
| `POST /api/open` | 裸 CSV 字节 + `X-Filename`（URL 编码），返回 `meta` |
| `GET /api/wave` | `start/end/channel/pixels` → `{series:{通道:[[x,y,index],…]}}` |
| `POST /api/detect` | `{file_id,start,end,min_duration}` → `{events,warnings}` |

数值与口径全部来自接口；界面不推断、不补值。未导入时显示空态。

## 构建

```powershell
cd D:\VVFLY\SomnusNext\plugins-ui\tools\waveform-studio
node build.mjs
```

产物 `dist/client.js`（约 33 KB；`react`/`react-dom` 由宿主提供，无 antd）。

## 生效

```powershell
# 1. 完全退出 Somnus（含托盘）
cd D:\VVFLY\SomnusNext
python -B tools\rebuild_next.py        # 会把这个插件复制到 app\resources\bundles
# 2. 重新打开；首次启动自动注册到 profile
```

## 边界

- 只做"看波形 + 看候选证据"，不做标注、导出、批量；
- 候选事件是工程波形结论，**不作诊断依据**；
- 不改内置波形页，也不改检测算法；算法改动仍需重建后端。

## 回滚

插件页停用/删除该插件 → 重启。内置「波形分析」不受影响。
