# 本机资源增量更新

这些 helpers 只更新 `app/resources/backend` 与明确声明的 home/feedback 五文件插件资源，不生成安装包，不写用户 profile，不改 ASAR。

先由各源码 owner 完成测试并锁源；构建真实 frontend（`page_design/frontend` 中 `pnpm build`）和 feedback 插件（`node plugins-ui/somnus-feedback/build.mjs`）。home 仅实际运行时依赖改变时重建。现有 frontend manifest/HTML/assets 一起进入新 backend，不另复制一份过期 web。

使用一个全新且外置的 TEMP 根：

```powershell
$env:SOMNUS_DEV_STORAGE = Join-Path $env:TEMP ('somnus-fai-' + [guid]::NewGuid().ToString('N').Substring(0,8))
python tools/freeze_local_backend.py --storage $env:SOMNUS_DEV_STORAGE --module server.team_feedback
```

冻结不走全量安装/平台网络 gate；实际调用已有 `build_electron.build_backend()`。全新 work/PYZ/cache 防止旧增量缓存掩盖修改。强制核验 auth/login/app/team_feedback/remote_data/ASGI 冻结 codeobject 与当前源码完全一致，核验整个 backend 文件 SHA、前端 manifest 与 index/embed/login 三入口。构建记录在外置根，不含密钥值。其他新增模块用额外 `--module module.name` 纳入核验。

生成计划后由协调者审查，确认 app 已退出再应用：

```powershell
python tools/local_resource_update.py plan --stage "$env:SOMNUS_DEV_STORAGE/deploy" --backend "$env:SOMNUS_DEV_STORAGE/artifacts/build/electron/backend/SomnusBackend" --plugin "somnus-feedback=plugins-ui/somnus-feedback" --verification "$env:SOMNUS_DEV_STORAGE/freeze-verification.json"
python tools/local_resource_update.py apply --stage "$env:SOMNUS_DEV_STORAGE/deploy"
```

计划校验全部构建文件，双重 probe `Somnus.exe` 和全部目标资源锁；只复制有变化的资源，先校验备份，再写入，最后逐文件 SHA 核验。`.env` 不接受为构建输入、不覆盖，只检查原值 SHA 未改变；不读取或输出其值。源哈希改变、安装资源改变、锁冲突都在写入前停止。发生部分复制失败会恢复已校验备份，只删本轮新文件，保留未触碰资源；任何恢复失败写 rollback.json，不宣称原子恢复。

显式恢复可使用：

```powershell
python tools/local_resource_update.py rollback --stage "$env:SOMNUS_DEV_STORAGE/deploy"
```

该操作要求 app 退出。备份与 receipt 留在 TEMP 外置根，用户资料、令牌、真实数据及 Git 不在更新范围。不要清理该根直到最终验收完成。

本轮已记录的例外：系统 TEMP 的标准 PyInstaller 在 EndUpdateResourceW 被拒，外置 D:\workspace mkdir 也被拒。协调者明确允许且仅允许 `storage/runtime-stage/fai1` 作本次可逆构建/备份。`freeze_local_backend.py --workspace-stage storage/runtime-stage/fai1` 仍使用原生标准资源API，`local_resource_update.py --approved-workspace-stage --stage storage/runtime-stage/fai1/deploy` 仅放行该精确备份路径。此例外不改 storage_paths、不提权、不自实现PE修改；失败不得继续换路径试探。

周报 AI 本轮同样明确授权且只新增 `storage/runtime-stage/wai1` 和 `wai1/deploy` 精确目录例外。复用 fresh backend / 6 auth 模块 PYZ / 全资源 SHA 流程；等源码与 Vite、feedback 插件最终产物锁定再构建，不改 home/ASAR、不自动 apply。其他新 repo 输出路径仍拒绝。

文档预览本轮仅授权 `storage/runtime-stage/docs1/deploy` 放6个文档插件资源的计划和变更备份（<8MB），不允许在此冻结backend或放Electron重运行时/带字体PDF。plugin-only计划省略 `--backend`，使用 `--plugin somnus-documents=plugins-ui/somnus-documents`；6资源为根4文件、dist/client.js和dist/THIRD_PARTY_NOTICES.txt。真实Electron重runtime只在单次TEMP内运行销毁，明确PNG/JSON/txt轻量证据另存批准的docpreview1-evidence，不把未启动renderer称为视觉验收成功。
