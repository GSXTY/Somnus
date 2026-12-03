import { useEffect, useRef, useState } from 'react'
import { HomeDashboard, HomeUpdate, homeModelLabel } from './LegacyHomeDashboard'
import { useWorkbench } from '../../../page_design/frontend/src/app/useWorkbench'
import type { Dashboard } from '../../../page_design/frontend/src/shared/types'
import './legacy-workbench.css'

export function LegacyWorkbench() {
  const [dark, setDark] = useState(() => document.body.hasAttribute('data-ds-dark-theme'))
  const [model, setModel] = useState('all')
  const [auto, setAuto] = useState(true)
  const { data, error, loading, reload } = useWorkbench('live', model, auto)
  const metadata = useRef<Pick<Dashboard, 'source' | 'period' | 'generated_at' | 'model_options'> | null>(null)
  if (data) metadata.current = { source: data.source, period: data.period, generated_at: data.generated_at, model_options: data.model_options ?? metadata.current?.model_options }
  const options = [{ value: 'all', label: '全部 YA70' }, ...(metadata.current?.model_options ?? []).filter(option => option.value !== 'all')]
    .filter((option, index, items) => items.findIndex(item => item.value === option.value) === index)
    .map(option => ({ ...option, label: homeModelLabel(option.value, option.label) }))
  if (!options.some(option => option.value === model)) options.push({ value: model, label: homeModelLabel(model) })
  const modelLabel = options.find(option => option.value === model)!.label
  const content = useRef<HTMLDivElement>(null)
  const [contentHeight, setContentHeight] = useState(0)
  useEffect(() => {
    if (!data || !content.current) return
    const element = content.current
    const measure = () => setContentHeight(element.getBoundingClientRect().height)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [data])
  useEffect(() => {
    const update = () => setDark(document.body.hasAttribute('data-ds-dark-theme'))
    const observer = new MutationObserver(update)
    observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
    update()
    return () => observer.disconnect()
  }, [])
  return <div className="somnus-native-home" data-ch-dark={dark ? 'true' : undefined}>
    <div className="home-workspace-panel somnus-legacy-home">
      <HomeUpdate data={data ?? metadata.current} loading={loading} error={error} auto={auto} model={model}
        modelOptions={options} onModelChange={setModel} onAutoChange={setAuto} onReload={reload} />
      {error && <p className="somnus-home-notice" role="alert">{error}</p>}
      <div className="ch-dashboard-content" aria-busy={loading} style={loading && !data && contentHeight ? { minHeight: contentHeight } : undefined}>
        <div ref={content}><HomeDashboard data={data} loading={loading} modelLabel={modelLabel} modelSpecific={model !== 'all'} dark={dark} /></div>
      </div>
    </div>
  </div>
}
