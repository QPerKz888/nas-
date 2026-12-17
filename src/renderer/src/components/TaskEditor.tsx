import { useGSAP } from '@gsap/react'
import gsap from 'gsap'
import {
  ChevronRight,
  FolderPlus,
  HardDrive,
  Loader2,
  Minus,
  Plus,
  Server,
  ShieldAlert,
  Trash2,
  X
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { createPortal } from 'react-dom'
import type { DiskInfo, SyncMode, SyncTask } from '../../../shared/types'
import { MODE_DESCRIPTION, MODE_LABEL } from '../../../shared/types'
import { basename, formatBytes, sourceAlias } from '../lib/format'
import { useApp } from './AppContext'
import { NasBrowserModal } from './NasBrowser'

const MODES: SyncMode[] = ['sync-only', 'delete-follow', 'grace-delete']

export function TaskEditor({
  task,
  onClose
}: {
  task: SyncTask | null
  onClose: () => void
}): JSX.Element {
  const { backend, state, refresh, notify, confirm } = useApp()
  const scope = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [name, setName] = useState(task?.name ?? '')
  const [sources, setSources] = useState<string[]>(task?.sources ?? [])
  const [targetDir, setTargetDir] = useState(task?.targetDir ?? '')
  const [mode, setMode] = useState<SyncMode>(task?.mode ?? 'sync-only')
  const [conflictPolicy, setConflictPolicy] = useState<'local-wins' | 'skip'>(
    task?.conflictPolicy ?? 'local-wins'
  )
  const [graceDays, setGraceDays] = useState(
    task?.graceDays ?? state.settings.defaultGraceDays
  )
  const [verifyHash, setVerifyHash] = useState(task?.verifyHash ?? false)
  const [disks, setDisks] = useState<DiskInfo[]>([])
  const [disksLoading, setDisksLoading] = useState(true)
  const [browserOpen, setBrowserOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useGSAP(
    () => {
      const mm = gsap.matchMedia()
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.from(scope.current, { opacity: 0, duration: 0.25, ease: 'power2.out' })
        gsap.from(panel.current, { x: 28, duration: 0.45, ease: 'power2.out' })
      })
      return () => mm.revert()
    },
    { scope }
  )

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !browserOpen) onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [browserOpen, onClose])

  useEffect(() => {
    let mounted = true
    backend
      .listDisks()
      .then((list) => {
        if (mounted) setDisks(list)
      })
      .catch((diskError) => {
        if (mounted) notify(`读取本机磁盘失败：${(diskError as Error).message}`, 'error')
      })
      .finally(() => {
        if (mounted) setDisksLoading(false)
      })
    return () => {
      mounted = false
    }
  }, [backend, notify])

  const toggleSource = (path: string): void => {
    setSources((current) =>
      current.includes(path) ? current.filter((item) => item !== path) : [...current, path]
    )
  }

  const addFolder = async (): Promise<void> => {
    try {
      const picked = await backend.pickFolder()
      if (picked && !sources.includes(picked)) setSources((current) => [...current, picked])
    } catch (pickError) {
      notify((pickError as Error).message, 'error')
    }
  }

  const aliases = useMemo(() => {
    const used: string[] = []
    return sources.map((source) => {
      const preset = task?.sourceAliases?.[source]
      let alias = preset && !used.includes(preset) ? preset : sourceAlias(source, used)
      while (used.includes(alias)) alias = `${alias} (2)`
      used.push(alias)
      return { source, alias }
    })
  }, [sources, task])

  const customSources = sources.filter((source) => !disks.some((disk) => disk.path === source))

  const validate = (): string | null => {
    if (!name.trim()) return '请填写任务名称'
    if (sources.length === 0) return '请至少勾选一个本机磁盘或文件夹'
    const fold = (value: string): string =>
      backend.platform === 'win32' ? value.toLowerCase() : value
    for (const source of sources) {
      for (const other of sources) {
        if (source !== other) {
          const a = fold(source.replace(/[\\/]+$/, ''))
          const b = fold(other.replace(/[\\/]+$/, ''))
          if (a.startsWith(`${b}\\`) || a.startsWith(`${b}/`)) {
            return '同步源之间存在包含关系，请只保留范围更大的那个'
          }
        }
      }
    }
    if (!targetDir) return '请选择 NAS 目标目录'
    return null
  }

  const save = async (): Promise<void> => {
    const validation = validate()
    if (validation) {
      setError(validation)
      return
    }
    setSaving(true)
    setError(null)
    try {
      await backend.saveTask({
        id: task?.id,
        name: name.trim(),
        sources,
        targetDir,
        mode,
        conflictPolicy,
        graceDays,
        verifyHash
      })
      await refresh()
      notify(task ? '任务已更新' : '任务已创建', 'success')
      onClose()
    } catch (saveError) {
      setError((saveError as Error).message)
    } finally {
      setSaving(false)
    }
  }

  const removeTask = async (): Promise<void> => {
    if (!task) return
    const confirmed = await confirm({
      title: `删除任务「${task.name}」`,
      description: '只删除任务配置与同步记录，NAS 上已经同步的文件不会被删除。',
      confirmLabel: '删除任务',
      tone: 'danger',
      details: [
        { label: '任务', value: task.name },
        { label: '目标目录', value: task.targetDir, muted: true }
      ]
    })
    if (!confirmed) return
    try {
      await backend.deleteTask(task.id)
      await refresh()
      notify('任务已删除', 'success')
      onClose()
    } catch (deleteError) {
      notify((deleteError as Error).message, 'error')
    }
  }

  return createPortal(
    <div className="drawer-overlay" ref={scope}>
      <div className="drawer-mask" onClick={onClose} />
      <div
        className="drawer task-editor"
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="editor-title"
      >
        <header className="drawer-head">
          <div>
            <span className="eyebrow">同步任务</span>
            <h2 id="editor-title">{task ? '编辑任务' : '新建任务'}</h2>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="关闭">
            <X size={18} strokeWidth={1.5} />
          </button>
        </header>

        <div className="drawer-body">
          <section className="editor-section">
            <div className="editor-section-head">
              <span className="section-index mono">01</span>
              <div>
                <h3>任务名称</h3>
                <p>一句话说明这份备份的用途。</p>
              </div>
            </div>
            <label className="field">
              <input
                type="text"
                value={name}
                maxLength={40}
                placeholder="例如：照片库、设计稿、工作资料"
                onChange={(event) => setName(event.target.value)}
              />
            </label>
          </section>

          <section className="editor-section">
            <div className="editor-section-head">
              <span className="section-index mono">02</span>
              <div>
                <h3>本机同步源</h3>
                <p>勾选整块磁盘，或添加具体的文件夹。</p>
              </div>
            </div>

            <div className="disk-list">
              {disksLoading ? (
                <div className="disk-loading">
                  <Loader2 size={15} className="spin" />
                  正在读取本机磁盘
                </div>
              ) : (
                disks.map((disk) => {
                  const checked = sources.includes(disk.path)
                  const usage = disk.totalBytes > 0 ? 1 - disk.freeBytes / disk.totalBytes : 0
                  return (
                    <label key={disk.path} className={`disk-row ${checked ? 'is-checked' : ''}`}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSource(disk.path)}
                      />
                      <span className="checkbox-ui" aria-hidden="true">
                        {checked ? <CheckGlyph /> : null}
                      </span>
                      <HardDrive size={16} strokeWidth={1.5} className="disk-icon" />
                      <span className="disk-main">
                        <span className="disk-label">{disk.label}</span>
                        <span className="disk-path mono">{disk.path}</span>
                      </span>
                      <span className="disk-usage">
                        <span className="disk-bar" aria-hidden="true">
                          <i style={{ transform: `scaleX(${Math.min(1, Math.max(0.02, usage))})` }} />
                        </span>
                        <span className="disk-free">{formatBytes(disk.freeBytes)} 可用</span>
                      </span>
                    </label>
                  )
                })
              )}
            </div>

            {customSources.length > 0 ? (
              <div className="custom-sources">
                <span className="field-label">已添加的文件夹</span>
                {customSources.map((source) => (
                  <div key={source} className="custom-source">
                    <FolderPlus size={14} strokeWidth={1.5} />
                    <span className="custom-source-name">
                      {aliases.find((item) => item.source === source)?.alias ?? basename(source)}
                    </span>
                    <span className="custom-source-path mono" title={source}>
                      {source}
                    </span>
                    <button
                      type="button"
                      className="icon-btn icon-btn-sm"
                      aria-label={`移除 ${source}`}
                      onClick={() => toggleSource(source)}
                    >
                      <X size={13} strokeWidth={1.5} />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            <button type="button" className="btn btn-secondary btn-sm add-folder" onClick={() => void addFolder()}>
              <FolderPlus size={14} strokeWidth={1.5} />
              添加文件夹
            </button>

            {sources.length > 0 && targetDir ? (
              <div className="mapping-preview">
                <span className="field-label">写入位置</span>
                {aliases.map(({ source, alias }) => (
                  <div key={source} className="mapping-row">
                    <span className="mapping-from">{basename(source)}</span>
                    <ChevronRight size={13} strokeWidth={1.5} />
                    <code className="mapping-to">{`${targetDir === '/' ? '' : targetDir}/${alias}`}</code>
                  </div>
                ))}
              </div>
            ) : null}
          </section>

          <section className="editor-section">
            <div className="editor-section-head">
              <span className="section-index mono">03</span>
              <div>
                <h3>NAS 目标目录</h3>
                <p>每个同步源会在该目录下建立同名子文件夹。</p>
              </div>
            </div>
            <button
              type="button"
              className={`path-picker ${targetDir ? 'is-set' : ''}`}
              onClick={() => setBrowserOpen(true)}
            >
              <Server size={16} strokeWidth={1.5} />
              <span className="path-picker-value mono">{targetDir || '选择 NAS 上的目录'}</span>
              <ChevronRight size={15} strokeWidth={1.5} />
            </button>
          </section>

          <section className="editor-section">
            <div className="editor-section-head">
              <span className="section-index mono">04</span>
              <div>
                <h3>同步与删除策略</h3>
                <p>删除 NAS 文件前一定会先列出清单并等待确认。</p>
              </div>
            </div>
            <div className="mode-list" role="radiogroup" aria-label="同步策略">
              {MODES.map((item) => {
                const active = mode === item
                return (
                  <div
                    key={item}
                    role="radio"
                    aria-checked={active}
                    tabIndex={0}
                    className={`mode-card ${active ? 'is-active' : ''}`}
                    onClick={() => setMode(item)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        setMode(item)
                      }
                    }}
                  >
                    <span className="radio-dot" aria-hidden="true" />
                    <div className="mode-body">
                      <div className="mode-title-row">
                        <h4>{MODE_LABEL[item]}</h4>
                        {item === 'grace-delete' ? (
                          <span className="tag tag-plain">推荐</span>
                        ) : null}
                      </div>
                      <p>{MODE_DESCRIPTION[item]}</p>
                      {item === 'grace-delete' && active ? (
                        <div className="grace-control" onClick={(event) => event.stopPropagation()}>
                          <span>观察期</span>
                          <div className="stepper">
                            <button
                              type="button"
                              aria-label="减少观察天数"
                              onClick={() => setGraceDays((value) => Math.max(1, value - 1))}
                            >
                              <Minus size={13} strokeWidth={1.7} />
                            </button>
                            <span className="stepper-value mono">{graceDays}</span>
                            <button
                              type="button"
                              aria-label="增加观察天数"
                              onClick={() => setGraceDays((value) => Math.min(90, value + 1))}
                            >
                              <Plus size={13} strokeWidth={1.7} />
                            </button>
                          </div>
                          <span>天</span>
                          <span className="grace-hint">期间文件恢复则取消删除</span>
                        </div>
                      ) : null}
                    </div>
                  </div>
                )
              })}
            </div>
          </section>

          <section className="editor-section">
            <div className="editor-section-head">
              <span className="section-index mono">05</span>
              <div>
                <h3>冲突与校验</h3>
                <p>两边都修改过同一文件时如何处理。</p>
              </div>
            </div>

            <div className="segmented segmented-wide" role="group" aria-label="冲突处理方式">
              <button
                type="button"
                className={conflictPolicy === 'local-wins' ? 'is-active' : ''}
                onClick={() => setConflictPolicy('local-wins')}
              >
                本机覆盖 NAS
              </button>
              <button
                type="button"
                className={conflictPolicy === 'skip' ? 'is-active' : ''}
                onClick={() => setConflictPolicy('skip')}
              >
                跳过并记录
              </button>
            </div>
            <p className="field-hint conflict-hint">
              {conflictPolicy === 'local-wins'
                ? '以本机文件为准覆盖 NAS，并在日志中标记为冲突覆盖。'
                : '保留 NAS 上的版本，跳过本机文件，并在日志中提示。'}
            </p>

            <div className="toggle-row">
              <div>
                <span className="toggle-title">复制后校验内容哈希</span>
                <p className="field-hint">下载远端文件比对 SHA-256，更严格但会明显变慢；默认只校验大小。</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={verifyHash}
                className={`switch ${verifyHash ? 'is-on' : ''}`}
                onClick={() => setVerifyHash((value) => !value)}
              >
                <span />
              </button>
            </div>
          </section>

          <div className="editor-security">
            <ShieldAlert size={15} strokeWidth={1.5} />
            <span>所有删除操作都会在执行前列出文件清单，并要求明确确认。</span>
          </div>

          {error ? (
            <p className="form-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>

        <footer className="drawer-foot">
          {task ? (
            <button type="button" className="link-btn link-danger" onClick={() => void removeTask()}>
              <Trash2 size={14} strokeWidth={1.5} />
              删除任务
            </button>
          ) : (
            <span className="foot-note">保存后可立即运行一次</span>
          )}
          <div className="drawer-foot-actions">
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              取消
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={saving}>
              {saving ? <Loader2 size={15} className="spin" /> : null}
              {saving ? '保存中' : '保存任务'}
            </button>
          </div>
        </footer>
      </div>

      {browserOpen ? (
        <NasBrowserModal
          backend={backend}
          initialPath={targetDir || '/'}
          onClose={() => setBrowserOpen(false)}
          onPick={(picked) => {
            setTargetDir(picked)
            setBrowserOpen(false)
          }}
        />
      ) : null}
    </div>,
    document.body
  )
}

function CheckGlyph(): JSX.Element {
  return (
    <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
      <path
        d="M2.2 6.4 4.7 8.8 9.8 3.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
