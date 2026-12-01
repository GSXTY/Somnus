/**
 * 业务工具插件入口：波形查看器（新版）。
 *
 * 与既有「波形分析」插件并存，互不影响：本插件自带页面实现，只调用本机服务的
 * 公开接口（/api/open、/api/wave、/api/detect），不嵌入内置 /events 页面。
 *
 * 三件事：
 *   1) 注册 `main` 面板（key 与卡片里的 panelKey 一致）；
 *   2) 向内置「工具」页的注册表 `somnusTools` 登记一张卡片；
 *   3) 注入样式。
 *
 * JSX 走 esbuild 经典转换，React 由 build.mjs 生成的 factory 提供。
 */
import { DetectorReport } from './DetectorReport'
import studioCss from './studio.css'

const PANEL_ID = 'plugin-tool-waveform-studio'
const LOCALE = 'somnus-tool-waveform-studio'
const STYLE_MARK = 'somnus-tool-waveform-studio'

type SlotsLike = {
  inject(key: string, callback: () => () => void): () => void
  register(options: Record<string, unknown>, component: (props: any) => any): () => void
}

type ToolRegistryLike = {
  register(entry: Record<string, unknown>): () => void
}

type ClientContext = {
  slots: SlotsLike
  effect(setup: () => (() => void) | void, label?: string): () => void
  inject(deps: string[], callback: (scope: any) => void): void
}

function injectStyles(): () => void {
  if (typeof document === 'undefined' || document.head === null) return () => {}
  const selector = `style[data-${STYLE_MARK}="styles"]`
  if (document.head.querySelector(selector) !== null) return () => {}
  const style = document.createElement('style')
  style.setAttribute('data-somnus-waveform-studio', 'styles')
  style.textContent = studioCss
  document.head.appendChild(style)
  return () => { style.remove() }
}

export const inject = ['slots']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => injectStyles(), 'somnus-tool-waveform-studio: styles')

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL_ID,
    locale: LOCALE,
  }, () => <DetectorReport />))

  ctx.inject(['somnusTools'], scope => {
    const registry = scope.get('somnusTools') as ToolRegistryLike | undefined
    if (!registry) return
    ctx.effect(() => registry.register({
      id: 'waveform-studio',
      title: 'Detector 报告',
      hint: '导入 Detector 报告，多通道看图与事件证据',
      prereq: 'files',
      icon: 'wave',
      panelKey: PANEL_ID,
      order: 4,
    }), 'somnus tool card: waveform-studio')
  })
}
