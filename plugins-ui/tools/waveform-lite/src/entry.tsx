/**
 * 工具插件入口：波形画图（仅画图）。
 *
 * 页面组件 WaveformLite 来自内置波形页的原版源码，只在挂载后隐藏内置的
 * 筛查/事件/反馈 UI；不修改任何页面源码、不动原波形分析插件。
 *
 * JSX 走 esbuild 经典转换，React 由 build.mjs 生成的 factory 提供。
 */
import { WaveformLite } from './WaveformLite'
import nativeToolsCss from '../../../../desktop/dsh_next/client/native-tools.css'

const PANEL_ID = 'plugin-tool-waveform-lite'
const LOCALE = 'somnus-waveform-lite'
const STYLE_MARK = 'somnus-waveform-lite'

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
  style.setAttribute('data-somnus-waveform-lite', 'styles')
  style.textContent = nativeToolsCss
  document.head.appendChild(style)
  return () => { style.remove() }
}

export const inject = ['slots']

export function apply(ctx: ClientContext): void {
  ctx.effect(() => injectStyles(), 'somnus-waveform-lite: styles')

  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL_ID,
    locale: LOCALE,
  }, () => <div className="somnus-native-tools"><WaveformLite active /></div>))

  ctx.inject(['somnusTools'], scope => {
    const registry = scope.get('somnusTools') as ToolRegistryLike | undefined
    if (!registry) return
    ctx.effect(() => registry.register({
      id: 'waveform-lite',
      title: '波形画图',
      hint: '多通道波形查看：缩放、平移、概览（仅画图）',
      prereq: 'files',
      icon: 'wave',
      panelKey: PANEL_ID,
      order: 5,
    }), 'somnus tool card: waveform-lite')
  })
}
