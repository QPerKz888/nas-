import {
  ChevronRight,
  FolderSync,
  LayoutDashboard,
  ScrollText,
  Server,
  Settings2
} from 'lucide-react'
import type { ConnectionInfo } from '../../../shared/types'
import { PROTOCOL_LABEL } from '../../../shared/types'
import type { Route } from './AppContext'

const ITEMS: Array<{
  route: Route
  label: string
  icon: typeof LayoutDashboard
}> = [
  { route: 'overview', label: '概览', icon: LayoutDashboard },
  { route: 'tasks', label: '同步任务', icon: FolderSync },
  { route: 'nas', label: 'NAS 文件', icon: Server },
  { route: 'logs', label: '运行日志', icon: ScrollText }
]

export function Sidebar({
  route,
  connection,
  pendingCount,
  onNavigate
}: {
  route: Route
  connection: ConnectionInfo
  pendingCount: number
  onNavigate: (route: Route) => void
}): import('react').JSX.Element {
  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
        <span className="brand-text">
          <strong>安仓</strong>
          <em>家用备份同步</em>
        </span>
      </div>

      <nav className="nav" aria-label="主导航">
        <p className="nav-label">工作台</p>
        {ITEMS.slice(0, 1).map((item) => (
          <NavRow
            key={item.route}
            item={item}
            active={route === item.route}
            onClick={() => onNavigate(item.route)}
          />
        ))}
        <p className="nav-label">同步</p>
        {ITEMS.slice(1, 3).map((item) => (
          <NavRow
            key={item.route}
            item={item}
            active={route === item.route}
            badge={item.route === 'tasks' && pendingCount > 0 ? String(pendingCount) : undefined}
            badgeLabel="个文件在观察期"
            onClick={() => onNavigate(item.route)}
          />
        ))}
        <p className="nav-label">记录</p>
        {ITEMS.slice(3).map((item) => (
          <NavRow
            key={item.route}
            item={item}
            active={route === item.route}
            onClick={() => onNavigate(item.route)}
          />
        ))}
      </nav>

      <div className="sidebar-foot">
        <button
          type="button"
          className={`nas-card ${route === 'settings' ? 'is-active' : ''}`}
          onClick={() => onNavigate('settings')}
        >
          <span className="nas-card-head">
            <span className="led is-on" aria-hidden="true" />
            <span className="nas-card-state">已连接</span>
            <ChevronRight size={14} strokeWidth={1.5} className="nas-card-arrow" />
          </span>
          <span className="nas-card-name">
            {connection.protocol === 'local' ? '演示 NAS' : '家庭 NAS'}
          </span>
          <span className="nas-card-meta">
            {PROTOCOL_LABEL[connection.protocol]} · {connection.username}
          </span>
          <span className="nas-card-address" title={connection.address}>
            {connection.username === '演示模式'
              ? '演示数据 · 仅本机'
              : connection.address.replace(/^https?:\/\//, '').replace(/^sftp:\/\//, '')}
          </span>
        </button>
        <button
          type="button"
          className={`nav-row nav-row-quiet ${route === 'settings' ? 'is-active' : ''}`}
          onClick={() => onNavigate('settings')}
        >
          <Settings2 size={16} strokeWidth={1.5} />
          <span>设置</span>
        </button>
        <p className="sidebar-version">安仓 1.0.0</p>
      </div>
    </aside>
  )
}

function NavRow({
  item,
  active,
  badge,
  badgeLabel,
  onClick
}: {
  item: (typeof ITEMS)[number]
  active: boolean
  badge?: string
  badgeLabel?: string
  onClick: () => void
}): import('react').JSX.Element {
  const Icon = item.icon
  return (
    <button
      type="button"
      className={`nav-row ${active ? 'is-active' : ''}`}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
    >
      <Icon size={16} strokeWidth={1.5} />
      <span>{item.label}</span>
      {badge ? (
        <span className="nav-badge" title={badgeLabel}>
          {badge}
        </span>
      ) : null}
    </button>
  )
}
