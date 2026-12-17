import { Clock3, FolderSync, Pencil, Play, Plus, ShieldCheck, Trash2 } from 'lucide-react'
import { useState, type JSX } from 'react'
import type { AppState, SyncMode, SyncTask } from '../../../shared/types'
import { MODE_DESCRIPTION, MODE_LABEL } from '../../../shared/types'
import { MODE_SHORT, RUN_STATUS_LABEL, basename, formatBytes, formatRelative } from '../lib/format'

const MODES: SyncMode[] = ['sync-only', 'delete-follow', 'grace-delete']

export function Tasks({
  state,
  onRun,
  onEdit,
  onDelete,
  onNew
}: {
  state: AppState
  onRun: (task: SyncTask) => Promise<void>
  onEdit: (task: SyncTask) => void
  onDelete: (task: SyncTask) => Promise<void>
  onNew: () => void
}): JSX.Element {
  const [runningId, setRunningId] = useState<string | null>(null)

  const run = async (task: SyncTask): Promise<void> => {
    setRunningId(task.id)
    try {
      await onRun(task)
    } finally {
      setRunningId(null)
    }
  }

  return (
    <div className="page tasks-page">
      <section className="page-toolbar">
        <div>
          <h2 className="section-title">全部任务</h2>
          <p className="section-sub">
            共 {state.tasks.length} 个任务，按创建顺序排列。删除策略在任务内单独设置。
          </p>
        </div>
      </section>

      {state.tasks.length === 0 ? (
        <section className="panel empty-panel">
          <FolderSync size={24} strokeWidth={1.5} />
          <h2>还没有同步任务</h2>
          <p>一次任务包含本机同步源、NAS 目标目录和一条删除策略。建议先从小范围文件夹试起。</p>
          <button type="button" className="btn btn-primary" onClick={onNew}>
            <Plus size={16} strokeWidth={1.5} />
            新建任务
          </button>
        </section>
      ) : (
        <ul className="task-cards">
          {state.tasks.map((task) => {
            const summary = state.runs.find((runItem) => runItem.taskId === task.id)
            const pendingCount = state.pending.filter((item) => item.taskId === task.id).length
            const statusClass =
              summary?.status === 'success'
                ? 'is-ok'
                : summary?.status === 'partial' || summary?.status === 'failed'
                  ? 'is-warn'
                  : 'is-idle'
            return (
              <li key={task.id} className="task-card">
                <div className="task-card-head">
                  <div className="task-card-title">
                    <span className={`run-dot ${statusClass}`} aria-hidden="true" />
                    <h3>{task.name}</h3>
                    <span className={`tag tag-${task.mode}`}>{MODE_LABEL[task.mode]}</span>
                    {task.mode === 'grace-delete' ? (
                      <span className="tag tag-plain">观察期 {task.graceDays} 天</span>
                    ) : null}
                    {pendingCount > 0 ? (
                      <span className="tag tag-plain">{pendingCount} 个待删除</span>
                    ) : null}
                  </div>
                  <div className="task-card-actions">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => void run(task)}
                      disabled={runningId !== null}
                    >
                      <Play size={14} strokeWidth={1.7} />
                      {runningId === task.id ? '分析中' : '立即同步'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => onEdit(task)}
                    >
                      <Pencil size={14} strokeWidth={1.5} />
                      编辑
                    </button>
                  </div>
                </div>

                <p className="task-desc">{MODE_DESCRIPTION[task.mode]}</p>

                <div className="task-detail-grid">
                  <div className="task-detail">
                    <span className="detail-label">同步源</span>
                    <div className="source-chips">
                      {task.sources.map((source) => (
                        <span key={source} className="source-chip" title={source}>
                          {task.sourceAliases?.[source] ?? basename(source)}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="task-detail">
                    <span className="detail-label">NAS 目标</span>
                    <span className="detail-value mono" title={task.targetDir}>
                      {task.targetDir}
                    </span>
                  </div>
                  <div className="task-detail">
                    <span className="detail-label">最近一次</span>
                    <span className="detail-value">
                      {summary ? (
                        <>
                          {formatRelative(summary.finishedAt)}
                          <span className={`run-status ${statusClass}`}>
                            {RUN_STATUS_LABEL[summary.status]}
                          </span>
                        </>
                      ) : (
                        '从未运行'
                      )}
                    </span>
                  </div>
                  <div className="task-detail">
                    <span className="detail-label">上次写入</span>
                    <span className="detail-value mono">
                      {summary ? formatBytes(summary.copiedBytes) : '—'}
                    </span>
                  </div>
                </div>

                <footer className="task-card-foot">
                  <span className="task-foot-item">
                    <Clock3 size={13} strokeWidth={1.5} />
                    {summary
                      ? `复制 ${summary.copied} · 删除 ${summary.deleted} · 失败 ${summary.failed}`
                      : '等待第一次同步'}
                  </span>
                  <button
                    type="button"
                    className="link-btn link-danger"
                    onClick={() => void onDelete(task)}
                  >
                    <Trash2 size={13} strokeWidth={1.5} />
                    删除任务
                  </button>
                </footer>
              </li>
            )
          })}
        </ul>
      )}

      <section className="strategy-note">
        <header>
          <ShieldCheck size={16} strokeWidth={1.5} />
          <h3>三种删除策略</h3>
        </header>
        <div className="strategy-grid">
          {MODES.map((mode) => (
            <div key={mode} className="strategy-item">
              <span className={`tag tag-${mode}`}>{MODE_SHORT[mode]}</span>
              <p>{MODE_DESCRIPTION[mode]}</p>
            </div>
          ))}
        </div>
        <p className="strategy-foot">
          无论使用哪种策略，删除 NAS 文件都会在执行前列出清单，并要求再次确认。
        </p>
      </section>
    </div>
  )
}
