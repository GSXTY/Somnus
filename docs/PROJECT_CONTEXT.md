# 项目上下文

## 四类东西互不等同

| 类别 | 位置 | 能否提交 | 说明 |
| --- | --- | --- | --- |
| 开发源码 | 仓库目录 | 是 | 不含任何构建产物 |
| 固定上游输入 | `vendor/dsh-next/`（子模块）、`desktop/dsh_next/upstream/app.asar` | 子模块指针入仓，归档不入仓 | 版本由 `source-lock.json` 与 `manifest.json` 锁定 |
| 构建产物 | `app/`、`page_design/web/` | 否 | 由 `storage_paths.py` / `desktop/storage-paths.mjs` 写到源码之外 |
| 个人运行数据 | `%APPDATA%/VVFLY/SomnusNext` | 否 | 账号、会话、数据库、日志 |

Git clone 不带个人配置、账号、数据库、已构建程序或第三方下载缓存。使用标准 Git 和项目锁文件，构建产物写到源码之外。

## 三层结构

**桌面外壳**：Electron 运行时，负责窗口、托盘、通知、更新和本机 API 桥。壳层版本由 `electron/package.json` 决定。

**Agent 工作台**：DSH Next 原生界面与会话内核，固定在 `vendor/dsh-next` 子模块的特定提交；Somnus 的改动以 overlay 形式叠加（`desktop/dsh_next/source-*.mjs`），不直接改上游源码。

**Python 服务**：本机 FastAPI 提供会话、数据查询、专家检测和账号门禁；`data_gateway/` 是 Linux 共享服务器上的可选网关。两者的部署位置、配置和密钥相互独立。

功能与代码的对应见 [功能地图](FEATURE_MAP.md)。

## 已退役

旧独立波形查看器、旧检测 MCP 和旧研究算法已从当前执行闭包退役，`/events` 与 `/index.html` 现在返回 HTTP 410。原始实现和研究证据可通过 Git 历史追溯，不能把历史目录作为当前导入依赖。

现行专家检测接口、源码编译及服务器账号/反馈/SQL/AI 权限继续维护。

## 版本的两个源头

`electron/package.json` 的 `version` 决定安装包文件名，`app_version.py` 的 `APP_VERSION` 决定 `/api/health` 与构建元数据。两者必须一致，用 `node tools/bump_version.mjs` 同步修改，不要手工只改一处。

源码版本与已发布版本是两件事：线上安装包由发布页记录的构建提交产生，源码通常领先。判断"某功能有没有发出去"看发布页，不看仓库。