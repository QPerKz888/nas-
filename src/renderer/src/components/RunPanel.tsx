import { useGSAP } from '@gsap/react'
import gsap from 'gsap'
import { AlertTriangle, Check, CircleStop, FileText, Loader2, ScrollText } from 'lucide-react'
import { useEffect, useRef, useState, type JSX } from 'react'
import type { ProgressEvent, RunSummary, SyncPlan } from '../../../shared/types'
import { MODE_LABEL } from '../../../shared/types'
import { formatBytes, formatDuration, formatSpeed } from '../lib/format'
import { useApp } from './AppContext'
import { Modal } from './Modal'

const PHASE_LABEL: Record<ProgressEvent['phase'], string> = {
  planning: '分析变化',
  copying: '复制文件',
  deleting: '删除 NAS 文件',
  verifying: '校验内容',
  done: '完成'
}

export function RunPanel({
  plan,
  onClose,
  onViewLogs
}: {
  plan: SyncPlan
  onClose: () => void
  onViewLogs: () => void
}): JSX.Element {
  const { backend, confirm, refresh } = useApp()
  const scope = useRef<HTMLDivElement>(null)
  const startedRef = useRef(false)
  const lastPathRef = useRef<string | null>(null)
  const [progress, setProgress] = useState<ProgressEvent | null>(null)
  const [summary, setSummary] = useState<RunSummary | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [stopping, setStopping] = useState(false)
  const [recent, setRecent] = useState<string[]>([])
  const [tick, setTick] = useState(0)

  const running = !summary && !error
  const total = plan.copies.length + plan.deletes.length
  const done = progress?.done ?? 0
  const ratio = summary ? 1 : total === 0 ? 0 : Math.min(1, done / total)
  const elapsed = (summary?.finishedAt ?? Date.now()) - (progress?.startedAt ?? Date.now())
  void tick

  useEffect(() => {
    const unsubscribe = backend.onEvent((event) => {
      if (event.type === 'run:progress' && event.progress.runId === plan.runId) {
        setProgress(event.progress)
        if (event.progress.current && event.progress.current !== lastPathRef.current) {
          lastPathRef.current = event.progress.current
          setRecent((items) => [event.progress.current!, ...items].slice(0, 6))
        }
      }
      if (event.type === 'run:done' && event.summary.id === plan.runId) {
        setSummary(event.summary)
      }
      if (event.type === 'run:error' && event.runId === plan.runId) {
        setError(event.message)
      }
    })

    if (!startedRef.current) {
      startedRef.current = true
      void backend
        .executeRun({ runId: plan.runId, confirmDeletes: true })
        .catch((executeError) => setError((executeError as Error).message))
    }

    return () => unsubscribe()
  }, [backend, plan.runId])

  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setTick((value) => value + 1), 500)
    return () => clearInterval(timer)
  }, [running])

  useGSAP(
    () => {
      if (!summary) return
      const mm = gsap.matchMedia()
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.from('.run-result', { opacity: 0, y: 8, duration: 0.4, ease: 'power2.out' })
      })
      return () => mm.revert()
    },
    { scope, dependencies: [summary] }
  )

  const requestStop = async (closeAfter = false): Promise<void> => {
    const ok = await confirm({
      title: '停止本次同步？',
      description: '正在复制的文件会先完成，已经完成的文件会保留；剩余文件会在下次同步时继续处理。',
      confirmLabel: '停止同步',
      tone: 'danger'
    })
    if (!ok) return
    setStopping(true)
    await backend.cancelRun(plan.runId)
    await refresh()
    if (closeAfter) onClose()
  }

  const close = (): void => {
    if (running && !error) {
      void requestStop(true)
      return
    }
    onClose()
  }

  const statusLabel = error
    ? '执行失败'
    : summary
      ? summary.status === 'success'
        ? '同步完成'
        : summary.status === 'cancelled'
          ? '已停止'
          : summary.status === 'partial'
            ? '部分完成'
            : '同步失败'
      : stopping
        ? '正在停止'
        : progress
          ? PHASE_LABEL[progress.phase]
          : '准备同步'

  return (
    <Modal
      width={700}
      onClose={close}
      className="run-modal"
      labelledBy="run-title"
      closeOnBackdrop={false}
    >
      <div ref={scope}>
        <header className="run-head">
          <div>
            <span className="eyebrow">同步执行</span>
            <h2 id="run-title">{plan.taskName}</h2>
            <p>
              {MODE_LABEL[plan.mode]} · 目标 <code>{plan.targetDir}</code>
            </p>
          </div>
          <div
            className={`run-status-badge ${
              error || summary?.status === 'failed'
                ? 'is-error'
                : summary
                  ? summary.status === 'success'
                    ? 'is-done'
                    : 'is-warn'
                  : 'is-live'
            }`}
          >
            {running && !stopping ? <Loader2 size={14} className="spin" /> : null}
            {summary?.status === 'success' ? <Check size={14} strokeWidth={2} /> : null}
            {summary && summary.status !== 'success' ? (
              <AlertTriangle size={14} strokeWidth={1.5} />
            ) : null}
            {statusLabel}
          </div>
        </header>

        <div className="run-progress-block">
          <div className="run-progress-top">
            <span className="run-count mono">
              {done} / {total} 个操作
            </span>
            <span className="run-bytes mono">
              {formatBytes(progress?.copiedBytes ?? 0)}
              <span className="run-bytes-total"> / {formatBytes(plan.totals.copyBytes)}</span>
            </span>
          </div>
          <div className={`run-track ${stopping ? 'is-stopping' : ''}`}>
            <span className="run-fill" style={{ transform: `scaleX(${ratio})` }} />
            <span className="run-node" style={{ left: `${ratio * 100}%` }} />
          </div>
          <div className="run-meta-row">
            <span>
              {summary
                ? summary.message
                : progress?.current
                  ? truncate(progress.current)
                  : '正在整理同步清单'}
            </span>
            <span className="mono">
              {formatSpeed(progress?.speedBytesPerSec ?? 0)} · {formatDuration(Math.max(0, elapsed))}
            </span>
          </div>
        </div>

        {summary ? null : (
        <div className="run-counters">
          <div>
            <span className="run-counter-label">已复制</span>
            <strong className="mono">{progress?.copied ?? 0}</strong>
          </div>
          <div>
            <span className="run-counter-label">已删除</span>
            <strong className="mono">{progress?.deleted ?? 0}</strong>
          </div>
          <div>
            <span className="run-counter-label">待删除</span>
            <strong className="mono">
              {Math.max(0, plan.deletes.length - (progress?.deleted ?? 0))}
            </strong>
          </div>
          <div>
            <span className="run-counter-label">失败</span>
            <strong className={`mono ${(progress?.failed ?? 0) > 0 ? 'is-warn' : ''}`}>
              {progress?.failed ?? 0}
            </strong>
          </div>
        </div>
        )}

        {recent.length > 0 && !summary ? (
          <div className="run-activity">
            <span className="field-label">最近处理</span>
            <ul>
              {recent.map((item, index) => (
                <li key={`${item}-${index}`} className={index === 0 ? 'is-current' : ''}>
                  <FileText size={13} strokeWidth={1.5} />
                  <span className="mono" title={item}>
                    {item}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {summary ? (
          <div className="run-result">
            <div className="run-result-stats">
              <div>
                <span>复制</span>
                <strong className="mono">{summary.copied}</strong>
                <em>{formatBytes(summary.copiedBytes)}</em>
              </div>
              <div>
                <span>删除</span>
                <strong className="mono">{summary.deleted}</strong>
                <em>{formatBytes(summary.deletedBytes)}</em>
              </div>
              <div>
                <span>冲突</span>
                <strong className="mono">{summary.conflicts}</strong>
                <em>{summary.conflicts > 0 ? '按任务设置处理' : '无冲突'}</em>
              </div>
              <div>
                <span>失败</span>
                <strong className={`mono ${summary.failed > 0 ? 'is-warn' : ''}`}>
                  {summary.failed}
                </strong>
                <em>{summary.failed > 0 ? '详见运行日志' : '无'}</em>
              </div>
            </div>
            {summary.status !== 'success' ? (
              <p className="run-result-message">{summary.message}</p>
            ) : null}
            <div className="run-result-actions">
              <button type="button" className="btn btn-ghost" onClick={onViewLogs}>
                <ScrollText size={15} strokeWidth={1.5} />
                查看日志
              </button>
              <button type="button" className="btn btn-primary" onClick={onClose}>
                完成
              </button>
            </div>
          </div>
        ) : error ? (
          <div className="run-result">
            <p className="run-error">{error}</p>
            <div className="run-result-actions">
              <button type="button" className="btn btn-ghost" onClick={onViewLogs}>
                <ScrollText size={15} strokeWidth={1.5} />
                查看日志
              </button>
              <button type="button" className="btn btn-primary" onClick={onClose}>
                关闭
              </button>
            </div>
          </div>
        ) : (
          <footer className="run-foot">
            <span className="run-foot-note">
              {plan.deletes.length > 0
                ? `已确认删除 ${plan.deletes.length} 个 NAS 文件`
                : '本次计划不包含删除操作'}
            </span>
            <button
              type="button"
              className="btn btn-danger-quiet"
              onClick={() => void requestStop(false)}
              disabled={stopping}
            >
              {stopping ? <Loader2 size={14} className="spin" /> : <CircleStop size={14} strokeWidth={1.5} />}
              {stopping ? '正在停止' : '停止同步'}
            </button>
          </footer>
        )}
      </div>
    </Modal>
  )
}

function truncate(path: string): string {
  if (path.length <= 72) return path
  return `…${path.slice(-69)}`
}
