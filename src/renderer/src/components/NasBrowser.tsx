import {
  ArrowUp,
  Check,
  File,
  Folder,
  FolderOpen,
  FolderPlus,
  Loader2,
  RefreshCw
} from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type JSX } from 'react'
import type { BackendApi, RemoteEntry } from '../../../shared/types'
import { formatBytes, formatFileDate, joinRemotePath, pathSegments } from '../lib/format'
import { Modal } from './Modal'
import { useApp } from './AppContext'

export function NasBrowserModal({
  backend,
  initialPath,
  onClose,
  onPick
}: {
  backend: BackendApi
  initialPath: string
  onClose: () => void
  onPick: (path: string) => void
}): JSX.Element {
  return (
    <Modal width={780} onClose={onClose} className="browser-modal" labelledBy="browser-title">
      <NasBrowser
        backend={backend}
        initialPath={initialPath}
        onClose={onClose}
        onPick={onPick}
        title="选择 NAS 目标目录"
      />
    </Modal>
  )
}

export function NasBrowser({
  backend,
  initialPath,
  onClose,
  onPick,
  title = 'NAS 文件',
  inline = false
}: {
  backend: BackendApi
  initialPath: string
  onClose?: () => void
  onPick?: (path: string) => void
  title?: string
  inline?: boolean
}): JSX.Element {
  const { notify } = useApp()
  const [path, setPath] = useState(initialPath || '/')
  const [entries, setEntries] = useState<RemoteEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [folderName, setFolderName] = useState('')
  const [creatingBusy, setCreatingBusy] = useState(false)
  const requestId = useRef(0)
  const inputRef = useRef<HTMLInputElement>(null)

  const load = useCallback(
    async (target: string): Promise<void> => {
      const id = requestId.current + 1
      requestId.current = id
      setLoading(true)
      setError(null)
      try {
        const list = await backend.browseRemote(target)
        if (requestId.current === id) {
          setEntries(list)
          setLoading(false)
        }
      } catch (loadError) {
        if (requestId.current === id) {
          setError((loadError as Error).message)
          setLoading(false)
        }
      }
    },
    [backend]
  )

  useEffect(() => {
    void load(path)
  }, [load, path])

  useEffect(() => {
    if (creating) inputRef.current?.focus()
  }, [creating])

  const segments = pathSegments(path)
  const parentPath = path === '/' ? '/' : path.slice(0, path.lastIndexOf('/')) || '/'

  const createFolder = async (): Promise<void> => {
    const name = folderName.trim()
    if (!name) return
    if (/[\\/]/.test(name)) {
      notify('文件夹名称不能包含斜杠', 'error')
      return
    }
    setCreatingBusy(true)
    try {
      await backend.createRemoteFolder(joinRemotePath(path, name))
      setFolderName('')
      setCreating(false)
      notify(`已创建文件夹「${name}」`, 'success')
      await load(path)
    } catch (createError) {
      notify((createError as Error).message, 'error')
    } finally {
      setCreatingBusy(false)
    }
  }

  return (
    <div className={`nas-browser ${inline ? 'is-inline' : ''}`}>
      <header className="browser-head">
        <div>
          <h2 id="browser-title">{title}</h2>
          <p>{inline ? '浏览 NAS 上的目录结构，任务目标可在这里选择。' : '选择存放备份的目录，可随时新建文件夹。'}</p>
        </div>
        <div className="browser-tools">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => void load(path)}
            disabled={loading}
            title="刷新"
          >
            <RefreshCw size={14} strokeWidth={1.5} className={loading ? 'spin' : ''} />
            刷新
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              setCreating(true)
              setFolderName('')
            }}
          >
            <FolderPlus size={14} strokeWidth={1.5} />
            新建文件夹
          </button>
        </div>
      </header>

      <div className="browser-bar">
        <button
          type="button"
          className="icon-btn"
          onClick={() => setPath(parentPath)}
          disabled={path === '/'}
          aria-label="返回上级目录"
        >
          <ArrowUp size={15} strokeWidth={1.5} />
        </button>
        <nav className="breadcrumb" aria-label="当前路径">
          {segments.map((segment, index) => (
            <span key={segment.path} className="crumb">
              {index > 0 ? <span className="crumb-sep">/</span> : null}
              <button
                type="button"
                className={index === segments.length - 1 ? 'is-current' : ''}
                onClick={() => setPath(segment.path)}
              >
                {segment.name}
              </button>
            </span>
          ))}
        </nav>
      </div>

      <div className="browser-body">
        {creating ? (
          <div className="new-folder-row">
            <FolderPlus size={15} strokeWidth={1.5} />
            <input
              ref={inputRef}
              value={folderName}
              placeholder="新文件夹名称"
              onChange={(event) => setFolderName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void createFolder()
                if (event.key === 'Escape') {
                  setCreating(false)
                  setFolderName('')
                }
              }}
            />
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={creatingBusy || !folderName.trim()}
              onClick={() => void createFolder()}
            >
              {creatingBusy ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
              创建
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setCreating(false)
                setFolderName('')
              }}
            >
              取消
            </button>
          </div>
        ) : null}

        <div className="browser-table">
          <div className="browser-table-head">
            <span>名称</span>
            <span>大小</span>
            <span>修改时间</span>
          </div>
          {loading ? (
            <div className="browser-loading" aria-label="正在读取目录">
              {Array.from({ length: 6 }).map((_, index) => (
                <div key={index} className="browser-skeleton" />
              ))}
            </div>
          ) : error ? (
            <div className="browser-error">
              <p>{error}</p>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => void load(path)}>
                重试
              </button>
            </div>
          ) : entries.length === 0 ? (
            <div className="browser-empty">
              <FolderOpen size={22} strokeWidth={1.5} />
              <p>这个目录是空的</p>
              <span>可以在上方新建文件夹，或选择其他目录。</span>
            </div>
          ) : (
            <ul className="browser-list">
              {entries.map((entry) => (
                <li key={entry.path}>
                  <button
                    type="button"
                    className={`browser-row ${entry.type === 'dir' ? 'is-dir' : ''}`}
                    onClick={() => {
                      if (entry.type === 'dir') setPath(entry.path)
                    }}
                    disabled={entry.type !== 'dir'}
                    title={entry.path}
                  >
                    <span className="browser-name">
                      {entry.type === 'dir' ? (
                        <Folder size={16} strokeWidth={1.5} />
                      ) : (
                        <File size={16} strokeWidth={1.5} />
                      )}
                      <span>{entry.name}</span>
                    </span>
                    <span className="browser-size mono">
                      {entry.type === 'dir' ? '—' : formatBytes(entry.size)}
                    </span>
                    <span className="browser-time mono">{formatFileDate(entry.mtimeMs)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <footer className="browser-foot">
        <span className="browser-path">
          <span>当前目录</span>
          <code>{path}</code>
        </span>
        <div className="browser-actions">
          {onClose ? (
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              取消
            </button>
          ) : null}
          {onPick ? (
            <button type="button" className="btn btn-primary" onClick={() => onPick(path)}>
              <Check size={15} strokeWidth={2} />
              选择此目录
            </button>
          ) : (
            <span className="browser-note">只读浏览</span>
          )}
        </div>
      </footer>
    </div>
  )
}
