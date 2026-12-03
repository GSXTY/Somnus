# 预装运营与反馈入口

Next 的 `stage-next.mjs` 和源码构建后的 `applySomnusBuiltOverlay` 共用 `source-overlay.mjs` 中 `pluginBundlePlan`。预装候选包含 `plugins-ui/somnus-home`、`plugins-ui/somnus-feedback`、`plugins-ui/somnus-documents` 和未退役的 tools。

反馈包名 `@local/somnus-feedback-plugin`；两个导航入口由同一插件注册，次序 -29/-28，运营总览由 home 插件注册为 -30。导航先后由客户端 order 决定，不依赖 bundles 的注册顺序。

反馈的资源白名单只复制：

- package.json
- index.js
- cordis.patch.yml
- icon.svg
- dist/client.js

不打包 src、构建脚本、node_modules、.env 或 sourcemap；运行时文件拒绝符号链接。plugin 必须先构建 dist/client.js。现有 seeder 在新 profile 初始化后自动枚举 resources/bundles，注册 manifest、创建 node_modules 链接及 provenance marker；已注册不重复，marker 记录后用户禁用不重新启用。不修改用户 profile、历史会话或配置。

验收：

```powershell
node --test desktop/dsh_next/bundle-plan.test.mjs desktop/dsh_next/preinstalled-feedback.test.mjs
node --test electron/bundled-plugins.test.cjs
```

新测试先验证真实运行时复制字节与资源白名单，再在临时空白 profile 检查 seeded manifest、链接到 resources/bundles 的实际 dist/client.js、重复启动和用户禁用。若 Windows 沙箱拒绝 junction，测试明确标为未完成该运行验证；不可用复制目录假装链接成功。安装版和真实用户资料不在这些测试的写入范围。

未来独立 Preview 策略也声明六个预装插件。`previewBundleEntries('somnus-feedback')` 与安装版一致仅允许上述五文件，既有 Preview 产物不自动改写或重建。
