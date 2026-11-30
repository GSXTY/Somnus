/**
 * 构建波形查看器插件（不 pnpm install、不联网）。
 *
 * 产物：dist/client.js
 *   window.__ModuleLoader__.load({ id: '@local/somnus-tool-waveform-studio', factory(require) { ... } })
 *   react / react-dom 由宿主模块表提供（external），其余全部打进 bundle。
 *   .css 用 text loader 变成字符串，由 entry.tsx 注入 <style>。
 *
 * 用法：在插件目录内 node build.mjs
 */
import { createRequire } from 'node:module'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PACKAGE_ID = '@local/somnus-tool-waveform-studio'
const require = createRequire(import.meta.url)
// plugins-ui/tools/waveform-studio/build.mjs → 仓库根目录（3 层）
const pluginRoot = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(pluginRoot, '..', '..', '..')
const frontendNodeModules = join(repoRoot, 'page_design', 'frontend', 'node_modules')

const esbuild = require(join(frontendNodeModules, 'esbuild'))

const entry = join(pluginRoot, 'src', 'entry.tsx')
const outDir = join(pluginRoot, 'dist')
const outFile = join(outDir, 'client.js')

const result = await esbuild.build({
  entryPoints: [entry],
  absWorkingDir: pluginRoot,
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'browser',
  target: ['es2020'],
  // 宿主只提供 react，没有 JSX runtime：经典转换 → React.createElement。
  jsx: 'transform',
  external: ['react', 'react-dom'],
  loader: { '.css': 'text' },
  nodePaths: [frontendNodeModules],
  minify: false,
  legalComments: 'none',
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'warning',
})

if (result.errors.length > 0) {
  for (const error of result.errors) console.error(error.text)
  process.exit(1)
}

const bundled = result.outputFiles[0].text
const indented = bundled.split('\n').map(line => (line === '' ? '' : `    ${line}`)).join('\n')

const wrapped = `/**
 * Somnus 业务工具插件客户端模块（波形查看器新版）。
 * 由 build.mjs 自动生成，请勿手改；重新构建：node build.mjs
 */
window.__ModuleLoader__.load({
  id: '${PACKAGE_ID}',
  factory(require) {
    var React = require('react');
    var module = { exports: {} };
    var exports = module.exports;
${indented}
    return module.exports;
  },
});
`

await mkdir(outDir, { recursive: true })
await writeFile(outFile, wrapped, 'utf8')

const bytes = Buffer.byteLength(wrapped, 'utf8')
console.log(`[somnus-tool-waveform-studio] wrote ${outFile} (${bytes} bytes, ${(bytes / 1024).toFixed(1)} KiB)`)
