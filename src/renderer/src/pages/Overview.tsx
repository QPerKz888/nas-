import { useGSAP } from '@gsap/react'
import gsap from 'gsap'
import {
  ArrowRight,
  Clock3,
  FolderSync,
  Play,
  Plus,
  ShieldCheck
} from 'lucide-react'
import { useMemo, useRef, useState, type JSX } from 'react'
import type { AppState, SyncTask } from '../../../shared/types'
import { MODE_SHORT, RUN_STATUS_LABEL, basename, formatBytes, formatDayLabel, formatRelative } from '../lib/format'
import type { Route } from '../components/AppContext'

const DAY = 24 * 60 * 60 * 1000

export function Overview({
  state,
  onRun,
  onEditTask,
  onNewTask,
  onNavigate
}: {
  state: AppState
  onRun: (task: SyncTask) => Promise<void>
  onEditTask: (task: SyncTask) => void
  onNewTask: () => void
  onNavigate: (route: Route) => void
}): JSX.Element {
  const scope = useRef<HTMLDivElement>(null)
  const [runningId, setRunningId] = useState<string | null>(null)
  const now = Date.now()

  const chart = useMemo(() => {
    const days: Array<{ start: number; label: string; bytes: number; isToday: boolean }> = []
    const startOfToday = new Date()
    startOfToday.setHours(0, 0, 0, 0)
    for (let offset = 13; offset >= 0; offset -= 1) {
      const start = startOfToday.getTime() - offset * DAY
      const end = start + DAY
      const bytes = state.runs
        .filter((run) => run.finishedAt >= start && run.finishedAt < end)
        .reduce((sum, run) => sum + run.copiedBytes + run.deletedBytes, 0)
      days.push({
        start,
        label: formatDayLabel(start),
        bytes,
        isToday: offset === 0
      })
    }
    const max = Math.max(1, ...days.map((day) => day.bytes))
    return { days, max, total: days.reduce((sum, day) => sum + day.bytes, 0) }
  }, [state.runs])

  useGSAP(
    () => {
      const mm = gsap.matchMedia()
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.from('.chart-bar', {
          scaleY: 0,
          duration: 0.7,
          ease: 'power2.out',
          stagger: 0.035,
          transformOrigin: '50% 100%',
          delay: 0.1
        })
      })
      return () => mm.revert()
    },
    { scope, dependencies: [chart.days] }
  )

  const handleRun = async (task: SyncTask): Promise<void> => {
    setRunningId(task.id)
    try {
      await onRun(task)
    } finally {
      setRunningId(null)
    }
  }

  const pendingItems = state.pending.slice(0, 4)
  const recentTasks = state.tasks.slice(0, 3)
  const lastRun = state.runs[0]

  return (
    <div className="page overview" ref={scope}>
      <section className="stat-row" aria-label="同步概况">
        <div className="stat">
          <span className="stat-label">同步任务</span>
          <span className="stat-value">
            {state.stats.taskCount}
            <em>个</em>
          </span>
          <span className="stat-note">
            {state.tasks.filter((task) => task.mode === 'sync-only').length} 个仅同步 ·{' '}
            {state.tasks.length - state.tasks.filter((task) => task.mode === 'sync-only').length} 个含删除策略
          </span>
        </div>
        <div className="stat">
          <span className="stat-label">观察中的删除</span>
          <span className="stat-value">
            {state.stats.pendingCount}
            <em>个文件</em>
          </span>
          <span className="stat-note">
            {state.stats.pendingCount === 0 ? '本机删除会先进入观察期' : '超过观察期才允许删除 NAS 文件'}
          </span>
        </div>
        <div className="stat">
          <span className="stat-label">到期提醒</span>
          <span className="stat-value">
            {state.stats.dueSoonCount}
            <em>个</em>
          </span>
          <span className="stat-note">
            {state.stats.dueSoonCount === 0 ? '暂无临近的删除' : '执行同步时需要逐项确认'}
          </span>
        </div>
        <div className="stat">
          <span className="stat-label">近 7 天写入</span>
          <span className="stat-value stat-value-sm">{formatBytes(state.stats.syncedBytes)}</span>
          <span className="stat-note">
            {state.stats.lastRunAt ? `上次同步 ${formatRelative(state.stats.lastRunAt)}` : '还没有运行记录'}
          </span>
        </div>
      </section>

      <div className="overview-grid">
        <section className="panel activity-panel">
          <header className="panel-head">
            <div>
              <h2>同步活动</h2>
              <p>近 14 天写入与删除的数据量</p>
            </div>
            <div className="panel-figure">
              <span className="mono">{formatBytes(chart.total)}</span>
              <span>合计</span>
            </div>
          </header>
          <div className="chart-wrap">
            <svg
              viewBox="0 0 640 220"
              role="img"
              aria-label="近 14 天同步活动柱状图"
              className="activity-chart"
            >
              {[0.25, 0.5, 0.75, 1].map((ratio) => (
                <g key={ratio}>
                  <line
                    x1="52"
                    x2="628"
                    y1={188 - ratio * 150}
                    y2={188 - ratio * 150}
                    className="chart-grid"
                  />
                  <text x="44" y={192 - ratio * 150} className="chart-axis" textAnchor="end">
                    {formatBytes(chart.max * ratio, 0)}
                  </text>
                </g>
              ))}
              <line x1="52" x2="628" y1="188" y2="188" className="chart-axis-line" />
              {chart.days.map((day, index) => {
                const height = day.bytes > 0 ? Math.max(4, (day.bytes / chart.max) * 150) : 2
                const x = 58 + index * 40.5
                return (
                  <g key={day.start}>
                    <rect
                      x={x}
                      y={188 - height}
                      width="22"
                      height={height}
                      rx="2"
                      className={`chart-bar ${day.isToday ? 'is-accent' : ''} ${day.bytes === 0 ? 'is-empty' : ''}`}
                    >
                      <title>
                        {day.label} · {formatBytes(day.bytes)}
                      </title>
                    </rect>
                    {index % 3 === 2 || index === 13 ? (
                      <text
                        x={x + 11}
                        y="210"
                        textAnchor="middle"
                        className={`chart-x ${day.isToday ? 'is-today' : ''}`}
                      >
                        {day.isToday ? '今天' : day.label}
                      </text>
                    ) : null}
                  </g>
                )
              })}
            </svg>
            {chart.total === 0 ? (
              <p className="chart-empty">还没有同步记录，运行一次任务后这里会出现活动</p>
            ) : null}
          </div>
          <footer className="panel-foot">
            <span className="legend">
              <i className="legend-swatch" />
              每日同步量
            </span>
            <span className="legend">
              <i className="legend-swatch is-accent" />
              今天
            </span>
            {lastRun ? (
              <span className="panel-foot-right">
                最近一次：{lastRun.taskName} · {RUN_STATUS_LABEL[lastRun.status]}
              </span>
            ) : null}
          </footer>
        </section>

        <section className="panel pending-panel">
          <header className="panel-head">
            <div>
              <h2>观察中的删除</h2>
              <p>本机已删除，等待观察期结束</p>
            </div>
            <ShieldCheck size={18} strokeWidth={1.5} className="panel-icon" />
          </header>
          {pendingItems.length === 0 ? (
            <div className="pending-empty">
              <p>没有等待删除的文件</p>
              <span>使用「稳态跟随删除」后，本机删除会先进入观察期。</span>
            </div>
          ) : (
            <ul className="pending-list">
              {pendingItems.map((item) => {
                const expiresAt = item.deletedAt + item.graceDays * DAY
                const remaining = expiresAt - now
                const daysLeft = Math.ceil(remaining / DAY)
                const ratio = Math.min(1, Math.max(0, (now - item.deletedAt) / (item.graceDays * DAY)))
                return (
                  <li key={`${item.taskId}-${item.key}`} className="pending-item">
                    <div className="pending-head">
                      <span className="pending-name" title={item.remotePath}>
                        {basename(item.remotePath)}
                      </span>
                      <span className={`pending-days ${remaining <= 0 ? 'is-due' : ''}`}>
                        {remaining <= 0 ? '已到期' : daysLeft <= 1 ? '今天到期' : `还剩 ${daysLeft} 天`}
                      </span>
                    </div>
                    <span className="pending-meta">
                      {item.taskName} · {formatRelative(item.deletedAt)}删除
                    </span>
                    <span className="pending-track" aria-hidden="true">
                      <i style={{ transform: `scaleX(${Math.max(0.04, ratio)})` }} />
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
          <footer className="panel-foot pending-foot">
            <span>删除只会在你确认同步后执行</span>
            <button type="button" className="link-btn" onClick={() => onNavigate('tasks')}>
              查看任务
              <ArrowRight size={14} strokeWidth={1.5} />
            </button>
          </footer>
        </section>
      </div>

      <section className="panel recent-panel">
        <header className="panel-head">
          <div>
            <h2>同步任务</h2>
            <p>最近一次同步与当前策略</p>
          </div>
          <button type="button" className="link-btn" onClick={() => onNavigate('tasks')}>
            全部任务
            <ArrowRight size={14} strokeWidth={1.5} />
          </button>
        </header>
        {recentTasks.length === 0 ? (
          <div className="empty-block">
            <FolderSync size={22} strokeWidth={1.5} />
            <div>
              <h3>还没有同步任务</h3>
              <p>选一个本机文件夹，再选 NAS 上的目标目录，就可以开始第一次备份。</p>
            </div>
            <button type="button" className="btn btn-primary" onClick={onNewTask}>
              <Plus size={16} strokeWidth={1.5} />
              新建任务
            </button>
          </div>
        ) : (
          <ul className="task-list">
            {recentTasks.map((task) => {
              const summary = state.runs.find((run) => run.taskId === task.id)
              return (
                <li key={task.id} className="task-row">
                  <span
                    className={`run-dot ${summary?.status === 'success' ? 'is-ok' : summary?.status === 'partial' || summary?.status === 'failed' ? 'is-warn' : 'is-idle'}`}
                    aria-hidden="true"
                  />
                  <div className="task-main">
                    <button
                      type="button"
                      className="task-name"
                      onClick={() => onEditTask(task)}
                    >
                      {task.name}
                    </button>
                    <span className="task-sub">
                      <span className={`tag tag-${task.mode}`}>{MODE_SHORT[task.mode]}</span>
                      <span>{task.sources.length} 个源</span>
                      <span className="task-path" title={task.targetDir}>
                        · {task.targetDir}
                      </span>
                    </span>
                  </div>
                  <div className="task-time">
                    <Clock3 size={14} strokeWidth={1.5} />
                    <span>{summary ? formatRelative(summary.finishedAt) : '从未运行'}</span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-quiet btn-sm"
                    onClick={() => void handleRun(task)}
                    disabled={runningId !== null}
                  >
                    <Play size={14} strokeWidth={1.7} />
                    {runningId === task.id ? '分析中' : '运行'}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
