import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import './somnus-workbench.css'
import './somnus-sidebar.css'
import { attachConfigurationRelay, nativeRefreshActivity } from '../../../page_design/frontend/src/configuration/embeddedConfigurationBridge.mjs'
import { NativeAgentSettings, NativeModelSettingsAction, NativeModelIdentity } from './NativeAgentSettings'
import { registerNativeAccountSettings } from './NativeAccountSettings'
import { registerNativeAccountReconnection } from './NativeAccountReconnection'
import { registerTaskNotifications } from './task-notifications'
export { NativeAccountReconnection } from './NativeAccountReconnection'
export { registerNativeAccountSettings, NativeAccountSettings, loadNativeAccountCenter } from './NativeAccountSettings'
export { installNativeFeedbackNavigation } from './NativeTeamFeedback'
import { somnusToolRegistry } from './toolRegistry'
export { NativeAgentSettings, NativeModelIdentity } from './NativeAgentSettings'

const NativeTools = lazy(() => import('./NativeTools'))

export interface SomnusApiBridge {
  request(path: string): Promise<{ status: number; body: ArrayBuffer }>
  origin(): Promise<string>
  acp?(): Promise<{ url: string; token: string }>
  setAcpModel?(modelId: string): Promise<boolean>
  setAcpApproval?(mode: 'auto' | 'readonly'): Promise<boolean>
  purgeSession?(sessionId: string): Promise<number>
  configuration?(method: string, args: unknown[]): Promise<unknown>
  onConfigurationUpdate?(listener: (update: unknown) => void): () => void
}

const localeId = 'somnus-workbench'
let inspectNativeActivity = () => ({ known: false, active: true })
const zh = {
  chat: '会话管理',
  tools: '工具',
  config: '配置中心',
  im: 'IM 机器人',
  codex: 'Codex',
  loading: '正在连接 Somnus…',
  imNotice: 'IM 机器人需要 DSH 插件宿主，稍后接入。',
}
const en: typeof zh = {
  chat: 'Chats',
  tools: 'Tools',
  config: 'Configuration',
  im: 'IM bot',
  codex: 'Codex',
  loading: 'Connecting to Somnus…',
  imNotice: 'The IM bot page needs the DSH plugin host and will be wired later.',
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'somnus-workbench': keyof typeof zh
  }
}

type PageKey = 'chat' | 'tools' | 'config' | 'im' | 'codex'
type IconName = 'chat' | 'tools' | 'config' | 'im' | 'codex'

const pages: readonly { id: MainPanelId; key: PageKey; view?: string; icon: IconName; order: number }[] = [
  { id: 'somnus-tools' as MainPanelId, key: 'tools', view: 'plugins', icon: 'tools', order: -8 },
]

function PanelIcon({ size, name }: { size: number; name: IconName }) {
  const paths: Record<IconName, ReactNode> = {
    chat: <><path d="M4.5 5.5h15v10h-9l-4 3.5v-3.5h-2z" /><path d="M8 9h8M8 12h5" /></>,
    tools: <><path d="m14.5 5.5 4 4-9 9-4-4z" /><path d="M6.5 16.5 5 18a2.1 2.1 0 0 1-3-3l1.5-1.5" /></>,
    config: <><circle cx="12" cy="12" r="3.2" /><path d="M12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2M6 6l1.6 1.6M16.4 16.4 18 18M18 6l-1.6 1.6M7.6 16.4 6 18" /></>,
    im: <><rect x="4" y="6" width="16" height="12" rx="3" /><path d="M8.5 21v-3M15.5 21v-3" /><circle cx="9" cy="12" r="1" /><circle cx="15" cy="12" r="1" /></>,
    codex: <><path d="m8 6-4 6 4 6M16 6l4 6-4 6M13 5l-2 14" /></>,
  }
  return <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true"
    fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    {paths[name]}
  </svg>
}

function SomnusFrame({ view }: { view: string }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const [origin, setOrigin] = useState<string>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    const bridge = (window as Window & { somnusApi?: SomnusApiBridge }).somnusApi
    if (!bridge?.origin) { setError('Somnus API 桥未就绪'); return }
    void bridge.origin().then(value => { if (active) setOrigin(value) })
      .catch(failure => { if (active) setError(failure instanceof Error ? failure.message : '连接失败') })
    return () => { active = false }
  }, [])
  useEffect(() => {
    if (!origin || !frame.current) return
    return attachConfigurationRelay(window, frame.current, new URL(origin).origin,
      (window as Window & { somnusApi?: SomnusApiBridge }).somnusApi, () => inspectNativeActivity())
  }, [origin, view])
  if (error) return <div className="somnus-frame-state" role="alert">{error}</div>
  if (!origin) return <div className="somnus-frame-state">正在连接 Somnus…</div>
  const className = view === 'dashboard' ? 'somnus-frame somnus-frame-dashboard' : 'somnus-frame'
  return <iframe ref={frame} key={view} className={className} title={view} src={`${origin}/workbench-assets/embed.html?somnus_parent_origin=${encodeURIComponent(window.location.origin)}#${view}`} />
}

function Panel({ page, t }: { page: typeof pages[number]; t: (key: keyof typeof zh) => string }) {
  if (page.key === 'tools') return <Suspense fallback={<div className="somnus-frame-state">正在加载工具…</div>}><NativeTools /></Suspense>
  if (!page.view) return <div className="somnus-frame-state">{t('imNotice')}</div>
  return <SomnusFrame view={page.view} />
}

/**
 * 把服务暴露给其它客户端插件。
 *
 * 依据（app.asar 内 `@deepseek-ai/dsh-client-ui-layout/lib/client.js`）：
 *   `const disposeService = ctx.reflect.provide('layout', layout)`
 * 即官方插件统一走 `ctx.reflect.provide(name, value)`。cordis 里 `ctx.reflect.provide`
 * 就是 `ctx.provide` 的 mixin（同一声明），两者等价；这里优先用 reflect，
 * 旧宿主没有 reflect 时退回 ctx.provide，两者都不可用则 warn 并跳过。
 */
function provideSomnusService(ctx: Context, name: string, value: unknown): () => void {
  const scope = ctx as unknown as {
    reflect?: { provide?: (service: string, serviceValue: unknown) => () => void }
    provide?: (service: string, serviceValue: unknown) => () => void
  }
  if (scope.reflect && typeof scope.reflect.provide === 'function') return scope.reflect.provide(name, value)
  if (typeof scope.provide === 'function') return scope.provide(name, value)
  console.warn(`[somnusTools] 宿主没有 ctx.reflect.provide/ctx.provide，无法暴露服务「${name}」`)
  return () => {}
}

type LayoutService = {
  selectPanel(panelId: string): void
}

export function registerSomnusWorkbench(ctx: Context): void {
  // 在 apply 的最前面暴露工具注册表：内置工具页与工具插件共用同一实例。
  // ctx.reflect.provide 内部就是 fiber.effect，注册随插件卸载自动回收。
  // cordis 的服务唤醒机制保证「插件先加载、服务后提供」也能拿到（见报告）。
  provideSomnusService(ctx, 'somnusTools', somnusToolRegistry)
  registerNativeAccountSettings(ctx)
  registerNativeAccountReconnection(ctx)
  registerTaskNotifications(ctx)

  // 卡片的点击行为由外壳注入：切到插件注册的 main 面板。
  // 面板尚未注册时 layout.selectPanel 会抛 `main panel "…" is not registered`，
  // 这里降级成 warn，避免一次点击把整页打挂。
  ctx.inject(['layout'], scope => {
    const layout = (scope as unknown as { layout: LayoutService }).layout
    ctx.effect(() => {
      somnusToolRegistry.setOpener(panelKey => {
        try {
          layout.selectPanel(panelKey)
        } catch (error) {
          console.warn(`[somnusTools] 无法切到工具面板「${panelKey}」：${error instanceof Error ? error.message : String(error)}`)
        }
      })
      return () => { somnusToolRegistry.setOpener(() => {}) }
    }, 'Somnus tool panel opener')
  })

  ctx.inject(['somnusSettings'], scope => {
    const settings = (scope as unknown as { somnusSettings: { open(section?: string): void } }).somnusSettings
    scope.slots.inject('conversation.input.model.options', () => scope.slots.register({
      name: 'conversation.input.model.options',
    }, ({ dismiss }: { dismiss(): void }) => <NativeModelSettingsAction dismiss={dismiss} onOpen={() => settings.open('models')} />))
  })
  const configuration = (method: string, args: unknown[]) => {
    const bridge = (window as Window & { somnusApi?: SomnusApiBridge }).somnusApi
    if (!bridge?.configuration) return Promise.reject(new Error('Agent 配置连接尚未就绪'))
    return bridge.configuration(method, args)
  }
  ctx.inject(['somnusNativeModelStyles'], scope => {
    const styles = (scope as unknown as { somnusNativeModelStyles: Record<string, string> }).somnusNativeModelStyles
    scope.slots.inject('settings.section', () => scope.slots.register({
      name: 'settings.section', id: 'somnus-external-agents', order: 12,
      label: () => '外部 Agent', inject: () => ({ configuration, styles }),
    }, NativeAgentSettings))
  })
  ctx.slots.inject('conversation.input.model.label', () => ctx.slots.register({
    name: 'conversation.input.model.label',
  }, NativeModelIdentity))
  ctx.inject(['sessions'], scope => {
    const sessions = (scope as unknown as { sessions: { list: { getSnapshot(): unknown } } }).sessions
    scope.effect(() => {
      inspectNativeActivity = () => nativeRefreshActivity(sessions.list.getSnapshot())
      return () => { inspectNativeActivity = () => ({ known: false, active: true }) }
    }, 'Somnus safe model refresh status')
  })
  ctx.effect(() => ctx.locale.register(localeId, { zh, en }), 'Somnus workbench labels')
  const t = ctx.locale.bind(localeId)
  for (const page of pages) {
    ctx.slots.inject('main', () => ctx.slots.register({
      name: 'main',
      key: page.id,
      locale: localeId,
    }, (props: PropsLocale<typeof localeId>) => <Panel page={page} t={props.t} />))
    ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
      name: 'sidebar.panellist',
      id: page.id,
      order: page.order,
      locale: localeId,
      label: () => t(page.key),
    }, ({ size }: PropsRuntime<'sidebar.panellist'>) => <PanelIcon size={size} name={page.icon} />))
  }
  ctx.inject(['uiWorkspace'], scope => {
    const workspace = scope.uiWorkspace as unknown as {
      archiveSession(sessionId: string, options?: { stopActivity?: boolean }): Promise<void>
    }
    scope.slots.inject('sidebar.workspaces.session.menu.item', () => scope.slots.register({
      name: 'sidebar.workspaces.session.menu.item',
      id: 'somnus-purge-session',
      order: 600,
      locale: localeId,
    }, ({ sessionId, useMenuOpenState }: { sessionId?: string; useMenuOpenState: () => readonly [boolean, (open: boolean) => void] }) => {
      const [, setMenuOpen] = useMenuOpenState()
      if (!sessionId) return null
      return <button type="button" role="menuitem" className="somnus-menu-item"
        onClick={async () => {
          setMenuOpen(false)
          if (!window.confirm('彻底删除会话？此操作不可恢复。')) return
          try {
            await workspace.archiveSession(sessionId, { stopActivity: true })
            await window.somnusApi?.purgeSession?.(sessionId)
          } catch (error) {
            window.alert('删除会话失败：' + (error instanceof Error ? error.message : String(error)))
          }
        }}><span className="somnus-menu-icon" aria-hidden="true">🗑</span>彻底删除会话</button>
    }))
  })
}





