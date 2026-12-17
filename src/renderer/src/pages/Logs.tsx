import { FolderOpen, RefreshCw, Search, ScrollText } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type JSX } from 'react'
import type { AppState, LogEntry, LogLevel } from '../../../shared/types'
import { formatTime } from '../lib/format'
import { useApp } from '../components/AppContext'

const LEVELS: Array<{ value: LogLevel | 'all'; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'info', label: '信息' },
  { value: 'warn', label: '警告' },
  { value: 'error', label: '错误' }
]

const LEVEL_LABEL: Record<LogLevel, string> = {
  info: '信息',
  success: '完成',
  warn: '警告',
  error: '错误'
}

export function Logs({ state }: { state: AppState }): JSX.Element {
  const { backend, isMock, notify } = useApp()
  const [level, setLevel] = useState<LogLevel | 'all'>('all')
  const [taskId, setTaskId] = useState('all')
  const [query, setQuery] = useState('')
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [updatedAt, setUpdatedAt] = useState<number>(Date.now())

  const load = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError(null)
    try {
      const entries = await backend.getLogs({ limit: 800 })
      setLogs(entries)
      setUpdatedAt(Date.now())
    } catch (loadError) {
      setError((loadError as Error).message)
    } finally {
      setLoading(false)
    }
  }, [backend])

  useEffect(() => {
    void load()
  }, [load, state.runs.length, state.runs[0]?.id])

  const filtered = useMemo(() => {
    return logs.filter((entry) => {
      if (level !== 'all' && entry.level !== level) return false
      if (taskId !== 'all' && entry.taskId !== taskId) return false
      if (query) {
        const text = query.toLowerCase()
        if (
          !entry.message.toLowerCase().includes(text) &&
          !(entry.path ?? '').toLowerCase().includes(text)
        ) {
          return false
        }
      }
      return true
    })
  }, [logs, level, taskId, query])

  const groups = useMemo(() => {
    const map = new Map<string, LogEntry[]>()
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    for (const entry of filtered) {
      const date = new Date(entry.time)
      date.setHours(0, 0, 0, 0)
      const label =
        date.getTime() === today.getTime()
          ? '今天'
          : new Intl.DateTimeFormat('zh-CN', {
              month: 'long',
              day: 'numeric',
              ...(date.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {})
            }).format(date)
      const list = map.get(label) ?? []
      list.push(entry)
      map.set(label, list)
    }
    return [...map.entries()]
  }, [filtered])

  const openFolder = async (): Promise<void> => {
    if (isMock) {
      notify('浏览器预览的日志保存在内存中，Electron 版会写入本地日志目录', 'info')
      return
    }
    try {
      await backend.openLogFolder()
    } catch (folderError) {
      notify((folderError as Error).message, 'error')
    }
  }

  return (
    <div className="page logs-page">
      <section className="logs-toolbar">
        <div className="segmented" role="group" aria-label="日志级别">
          {LEVELS.map((item) => (
            <button
              key={item.value}
              type="button"
              className={level === item.value ? 'is-active' : ''}
              onClick={() => setLevel(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <select
          className="select"
          value={taskId}
          onChange={(event) => setTaskId(event.target.value)}
          aria-label="按任务筛选"
        >
          <option value="all">全部任务</option>
          {state.tasks.map((task) => (
            <option key={task.id} value={task.id}>
              {task.name}
            </option>
          ))}
        </select>

        <label className="search-field">
          <Search size={15} strokeWidth={1.5} />
          <input
            type="text"
            value={query}
            placeholder="搜索文件或消息"
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>

        <div className="logs-toolbar-end">
          <button
            type="button"
            className="icon-btn"
            onClick={() => void load()}
            aria-label="刷新日志"
            title="刷新"
          >
            <RefreshCw size={15} strokeWidth={1.5} className={loading ? 'spin' : ''} />
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void openFolder()}>
            <FolderOpen size={14} strokeWidth={1.5} />
            打开日志目录
          </button>
        </div>
      </section>

      <section className="panel logs-panel">
        <header className="logs-head">
          <div>
            <h2>同步记录</h2>
            <p>
              {filtered.length} 条 · 更新于 {formatTime(updatedAt)} · 日志不记录密码
            </p>
          </div>
          {!isMock ? <span className="logs-mode">本地文件</span> : <span className="logs-mode">预览数据</span>}
        </header>

        {loading ? (
          <div className="logs-loading">
            {Array.from({ length: 8 }).map((_, index) => (
              <div key={index} className="log-skeleton" />
            ))}
          </div>
        ) : error ? (
          <div className="browser-error">
            <p>{error}</p>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void load()}>
              重试
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="logs-empty">
            <ScrollText size={22} strokeWidth={1.5} />
            <p>没有符合条件的日志</p>
            <span>换一个筛选条件，或运行一次同步。</span>
          </div>
        ) : (
          <div className="logs-body">
            {groups.map(([label, entries]) => (
              <div key={label} className="log-group">
                <h3 className="log-date">{label}</h3>
                <ul>
                  {entries.map((entry) => (
                    <li key={entry.id} className="log-row">
                      <span className="log-time mono">{formatTime(entry.time)}</span>
                      <span className={`log-level log-${entry.level}`}>{LEVEL_LABEL[entry.level]}</span>
                      <span className="log-message">
                        {entry.message}
                        {entry.path ? (
                          <code className="log-path" title={entry.path}>
                            {entry.path}
                          </code>
                        ) : null}
                      </span>
                      <span className="log-task">{entry.taskName ?? '系统'}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
