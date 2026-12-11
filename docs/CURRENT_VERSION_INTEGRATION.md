# 当前已验功能的源码集成

本次以 main 的 93ad0ddc609090c2859113448e514339872a3f9f 为基础，包含 PR #24 的反馈工作视图和 PR #25 的账号中心。两个原 PR 保留，审查时请避免重复合并。本次不更新本机 app/app-test，不发布安装包，也不提交运行资源、用户配置、会话、真实数据或备份。

## 行为变化

- 反馈：全部反馈、我负责的待办、未分配待办；分析失败、待复核、原文更新待重分入口；进度、空态、网络失败和身份变化恢复。
- 账号：概览、按需展开的改密/创建成员表单、成员搜索、二次确认、权限变化清理和不确定写入恢复。
- 回归：密码规则仍按 Unicode 码点计 6–128 字符。新表单提交时显示输入错误，因此旧测试不能再要求非法密码时按钮禁用；测试通过真实表单提交确认非法输入不发送请求，合法边界提交一次。成员操作后先刷新列表再打开重置。

## 正式插件仍加载旧目录时

曾发现正式 profile 的反馈插件依赖和 junction 仍指向旧安装目录。只更新新安装目录的预置插件不能改变这个既有链接；当前启动 seeder 会保留已启用插件。

诊断工具显式执行，不在启动时自动修改用户配置：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\diagnostics\repair-feedback-plugin.ps1 -PreviousInstallDirectory "<旧安装目录>" -InstallDirectory "<当前安装目录>"
```

默认仅检查并显示计划。确认路径后，正常退出 Somnus（含托盘），再加 `-Apply`：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\diagnostics\repair-feedback-plugin.ps1 -PreviousInstallDirectory "<旧安装目录>" -InstallDirectory "<当前安装目录>" -Apply
```

安装目录为含 Somnus.exe 的 app 目录。默认 profile 从 APPDATA 推导；可用 `-ProfileDirectory` 指定明确的 desktop profile。旧目录必须显式提供，工具不猜测。仅当启用的反馈依赖与唯一 junction 都精确匹配旧目标，且新包名称正确时执行。备份原 manifest 和旧目标记录，非递归移除 junction 本身，新建指向当前安装目录的 junction，原子替换 manifest；失败恢复原链接和 manifest，遇外部修改则保留并要求人工复核。其他插件、账号、会话和数据不变。

Windows PowerShell 5 的 File.Replace 第三参数使用真实备份路径；不能传 null（可能转为空路径）。本次修复先前失败时，原依赖与 junction 已回滚。用户真实配置修复是否成功仍待其执行回报；源码/合成验证不代表该用户 profile 已修复。

## 验证

```powershell
node --test page_design/frontend/tests/*.test.mjs
powershell -NoProfile -ExecutionPolicy Bypass -File tools\diagnostics\repair-feedback-plugin.test.ps1
python -B tools/source_checks.py
```

诊断测试只用临时普通文件，覆盖语法、错误身份拒绝、Windows PowerShell 5 的真实原子替换/备份和 manifest 恢复。当前沙箱禁止创建 junction，因此完整 junction 集成测试未执行。真实用户配置未由测试读取或写入。完整 source_checks 需要按项目约定准备 pinned DSH checkout 和前端依赖，以 CI 结果为准。

