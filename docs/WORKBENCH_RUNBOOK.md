# 当前工作台运行与验证

产品通过 Electron Next 原生入口启动，Host 在 `desktop/dsh_next/host/`，工作台覆盖层在 `desktop/dsh_next/client/`。默认首页插件为 `plugins-ui/somnus-home/`；反馈和文档为独立预装插件，共享 React 页面在 `page_design/frontend/`。插件顺序和稳定页面 ID 不通过复制第二套页面实现。

源码开发、实际运行程序和公开安装包是不同状态。用户启动与登录见 [使用指南](../USER_GUIDE.md)，源码构建见 [SOURCE_BUILD.md](SOURCE_BUILD.md)，安装包流程见 [RELEASING_BETA.md](RELEASING_BETA.md)。`python launcher.py` 只用于本机服务开发，不能代替原生登录门禁。旧 `/events` 页面和独立 viewer 已退役。

## 数据和状态

运营总览走当前账号授权的服务器聚合接口，仅访问允许的表，不能展示原始用户详情。未知指标保留 null，真实 0 保留 0；业务服务失败不回退到演示值或本机数据库。统计定义见 [USER_ANALYTICS_CONTRACT.md](USER_ANALYTICS_CONTRACT.md)，接口以 `data_gateway/app.py`、`agent_core/live_dashboard.py` 及相应测试为准。

登录、插件、数据授权和工具审批各有边界；通知只帮助定位原会话，不代替批准。模型和服务器配置不可从日志、客户端包或网页中泄露。

## 验证层次

```sh
python -B tools/source_checks.py
pnpm --dir page_design/frontend build
```

源码检查不安装应用、不运行真实浏览器，也不打安装包。固定上游源码编译工作流会生成实际待验收应用；内测安装包工作流另行调用 NSIS 并只上传产物。源码/合成测试通过不代表 Windows 系统通知、实际窗口、首次安装或生产服务器已验收。

`tools/build/build_windows.py` 与 `tools/build/build_macos.py` 是兼容构建脚本；当前 Next 路线以 source-build 及发布文档为准。不得用兼容壳替代当前产品入口。所有构建产物写到源码之外，不从旧 dist 目录猜交付结果。
