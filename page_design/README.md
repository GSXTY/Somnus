# 共享页面源码

`frontend/` 是登录、账号、反馈及其他共享 React 页面与测试；当前桌面原生外壳来自 `desktop/dsh_next/client/`，默认首页、反馈、文档与检测工具插件在 `plugins-ui/`。

`web/` 是构建资源，由本机 Python 服务通过同源授权接口提供；不提交生成文件。`dashboard.html/css/js` 与 `vendor/` 仍用于现有兼容静态路由，不等同于当前首页。旧 `events.css`、独立 viewer、`/events` iframe 与旧 NativeWaveform 已退役。

在项目根目录运行：

```sh
pnpm --dir page_design/frontend install --frozen-lockfile
pnpm --dir page_design/frontend test
pnpm --dir page_design/frontend build
```

`launcher.py` 用于 Python 服务开发，不能代替完整原生登录门禁和 Electron 验收。网页使用同源相对 API，不绕过原生权限。UI 构建、源码测试、实际安装与真实数据验收分别记录；统计未知值不能当作 0，错误不能回退为演示结果。

详细分工见 [架构](../docs/AGENT_PLATFORM_PLAN.md)，完整桌面构建见 [SOURCE_BUILD.md](../docs/SOURCE_BUILD.md)。
