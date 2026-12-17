import type { ReactNode, JSX } from 'react'
import type { ConnectionInfo } from '../../../shared/types'
import { PROTOCOL_LABEL } from '../../../shared/types'
import type { Route } from './AppContext'

const META: Record<Route, { title: string; subtitle: string }> = {
  overview: { title: '概览', subtitle: '本机与 NAS 的同步状态' },
  tasks: { title: '同步任务', subtitle: '选择同步源、目标目录与删除策略' },
  nas: { title: 'NAS 文件', subtitle: '浏览远端目录，确认文件落点' },
  logs: { title: '运行日志', subtitle: '每一次复制与删除都有记录' },
  settings: { title: '设置', subtitle: '连接信息、数据与隐私' }
}

export function Header({
  route,
  connection,
  onNavigateSettings,
  actions
}: {
  route: Route
  connection: ConnectionInfo
  onNavigateSettings: () => void
  actions?: ReactNode
}): JSX.Element {
  const meta = META[route]
  return (
    <header className="topbar">
      <div className="topbar-title">
        <h1>{meta.title}</h1>
        <p>{meta.subtitle}</p>
      </div>
      <div className="topbar-actions">
        <button
          type="button"
          className="connection-chip"
          onClick={onNavigateSettings}
          title={connection.address}
        >
          <span className="led is-on" aria-hidden="true" />
          <span className="connection-chip-protocol">
            {connection.username === '演示模式' ? '演示模式' : PROTOCOL_LABEL[connection.protocol]}
          </span>
          <span className="connection-chip-address">
            {connection.username === '演示模式'
              ? '仅本机'
              : connection.address.replace(/^https?:\/\//, '').replace(/^sftp:\/\//, '')}
          </span>
        </button>
        {actions}
      </div>
    </header>
  )
}
