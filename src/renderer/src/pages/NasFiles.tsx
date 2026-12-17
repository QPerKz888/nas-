import { Info } from 'lucide-react'
import type { JSX } from 'react'
import { useApp } from '../components/AppContext'
import { NasBrowser } from '../components/NasBrowser'

export function NasFiles(): JSX.Element {
  const { backend, state } = useApp()
  return (
    <div className="page nas-page">
      <div className="nas-note">
        <Info size={15} strokeWidth={1.5} />
        <span>
          {state.connection?.info.rootLabel && state.connection.info.rootLabel !== '/'
            ? `当前 NAS 根目录：${state.connection.info.rootLabel} · `
            : ''}
          这里用于确认远端目录结构。创建同步任务时，可直接在任务里选择目标目录。
        </span>
      </div>
      <section className="panel nas-panel">
        <NasBrowser backend={backend} initialPath="/" title="NAS 目录" inline />
      </section>
    </div>
  )
}
