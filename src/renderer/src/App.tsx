import { useGSAP } from '@gsap/react'
import gsap from 'gsap'
import { Plus, TriangleAlert } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react'
import type { AppState } from '../../shared/types'
import { backend, isBrowserPreview } from './backend'
import {
  AppContext,
  type AppContextValue,
  type ConfirmOptions as LocalConfirmOptions,
  type Route
} from './components/AppContext'
import { ConfirmDialog, type PendingConfirm } from './components/ConfirmDialog'
import { DeleteConfirmDialog } from './components/DeleteConfirmDialog'
import { Header } from './components/Header'
import { RunPanel } from './components/RunPanel'
import { Sidebar } from './components/Sidebar'
import { TaskEditor } from './components/TaskEditor'
import { Toasts, type ToastItem } from './components/Toasts'
import { Connect } from './pages/Connect'
import { Logs } from './pages/Logs'
import { NasFiles } from './pages/NasFiles'
import { Overview } from './pages/Overview'
import { Settings } from './pages/Settings'
import { Tasks } from './pages/Tasks'
import type { SyncPlan, SyncTask } from '../../shared/types'

export default function App(): JSX.Element {
  const [state, setState] = useState<AppState | null>(null)
  const [bootError, setBootError] = useState<string | null>(null)
  const [route, setRoute] = useState<Route>('overview')
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editorTask, setEditorTask] = useState<SyncTask | null>(null)
  const [runPlan, setRunPlan] = useState<SyncPlan | null>(null)
  const [deletePlan, setDeletePlan] = useState<SyncPlan | null>(null)
  const toastId = useRef(0)
  const contentRef = useRef<HTMLDivElement>(null)

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const next = await backend.getState()
      setState(next)
    } catch (error) {
      setBootError((error as Error).message)
    }
  }, [])

  useEffect(() => {
    void backend
      .getState()
      .then((next) => setState(next))
      .catch((error) => setBootError((error as Error).message))
    const unsubscribe = backend.onEvent((event) => {
      if (event.type === 'state') setState(event.state)
    })
    return unsubscribe
  }, [])

  const notify = useCallback((message: string, tone: 'info' | 'success' | 'error' = 'info'): void => {
    toastId.current += 1
    const id = toastId.current
    setToasts((items) => [...items, { id, message, tone }])
    window.setTimeout(() => {
      setToasts((items) => items.filter((item) => item.id !== id))
    }, 4200)
  }, [])

  const confirm = useCallback(
    (options: LocalConfirmOptions): Promise<boolean> =>
      new Promise((resolve) => {
        setPendingConfirm((current) => {
          current?.resolve(false)
          return { ...options, resolve }
        })
      }),
    []
  )

  const navigate = useCallback((next: Route): void => {
    setRoute(next)
  }, [])

  const openTaskEditor = useCallback((task?: SyncTask | null): void => {
    setEditorTask(task ?? null)
    setEditorOpen(true)
  }, [])

  const startTaskRun = useCallback(
    async (task: SyncTask): Promise<void> => {
      try {
        const result = await backend.planRun(task.id)
        if (!result.hasChanges) {
          const pending = result.plan.pending.length
          notify(
            pending > 0
              ? `没有需要同步的变化，${pending} 个文件仍在观察期`
              : '已经是最新，没有需要同步的变化',
            'info'
          )
          await refresh()
          return
        }
        if (result.plan.requiresConfirmation) {
          setDeletePlan(result.plan)
        } else {
          setRunPlan(result.plan)
        }
      } catch (error) {
        notify((error as Error).message, 'error')
      }
    },
    [backend, notify, refresh]
  )

  const beginRun = useCallback(async (plan: SyncPlan): Promise<void> => {
    setDeletePlan(null)
    setRunPlan(plan)
  }, [])

  const deleteTask = useCallback(
    async (task: SyncTask): Promise<void> => {
      const ok = await confirm({
        title: `删除任务「${task.name}」`,
        description: '只删除任务配置与同步记录，NAS 上已经同步的文件不会被删除。',
        confirmLabel: '删除任务',
        tone: 'danger',
        details: [
          { label: '同步源', value: task.sources.join('、'), muted: true },
          { label: '目标目录', value: task.targetDir, muted: true }
        ]
      })
      if (!ok) return
      try {
        await backend.deleteTask(task.id)
        await refresh()
        notify('任务已删除', 'success')
      } catch (error) {
        notify((error as Error).message, 'error')
      }
    },
    [backend, confirm, notify, refresh]
  )

  useGSAP(
    () => {
      if (!contentRef.current) return
      const mm = gsap.matchMedia()
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.from('.route-view', { opacity: 0, y: 8, duration: 0.35, ease: 'power2.out' })
      })
      return () => mm.revert()
    },
    { scope: contentRef, dependencies: [route] }
  )

  useEffect(() => {
    if (state && !state.connection) {
      setEditorOpen(false)
      setRunPlan(null)
      setDeletePlan(null)
    }
  }, [state])

  const contextValue = useMemo<AppContextValue | null>(() => {
    if (!state) return null
    return {
      backend,
      state,
      isMock: isBrowserPreview,
      notify,
      confirm,
      navigate,
      refresh,
      openTaskEditor,
      startTaskRun,
      runPlan: beginRun
    }
  }, [state, notify, confirm, navigate, refresh, openTaskEditor, startTaskRun, beginRun])

  if (bootError) {
    return (
      <div className="boot">
        <TriangleAlert size={22} strokeWidth={1.5} />
        <h1>无法读取本机配置</h1>
        <p>{bootError}</p>
        <button type="button" className="btn btn-secondary" onClick={() => window.location.reload()}>
          重新加载
        </button>
      </div>
    )
  }

  if (!state || !contextValue) {
    return (
      <div className="boot">
        <span className="brand-mark" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
        <p>正在读取本机配置</p>
      </div>
    )
  }

  if (!state.connection) {
    return (
      <>
        <Connect
          backend={backend}
          lastConnection={state.lastConnection}
          onConnected={(next) => {
            setState(next)
            setRoute('overview')
          }}
        />
        <Toasts items={toasts} onDismiss={(id) => setToasts((items) => items.filter((item) => item.id !== id))} />
      </>
    )
  }

  const connection = state.connection

  return (
    <AppContext.Provider value={contextValue}>
      <div className="app-shell">
        <Sidebar
          route={route}
          connection={connection}
          pendingCount={state.stats.pendingCount}
          onNavigate={navigate}
        />
        <div className="app-body">
          <Header
            route={route}
            connection={connection}
            onNavigateSettings={() => navigate('settings')}
            actions={
              route === 'overview' || route === 'tasks' ? (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => openTaskEditor(null)}>
                  <Plus size={15} strokeWidth={1.7} />
                  新建任务
                </button>
              ) : undefined
            }
          />
          <main className="app-content" ref={contentRef}>
            <div className="route-view" key={route}>
              {route === 'overview' ? (
                <Overview
                  state={state}
                  onRun={startTaskRun}
                  onEditTask={(task) => openTaskEditor(task)}
                  onNewTask={() => openTaskEditor(null)}
                  onNavigate={navigate}
                />
              ) : null}
              {route === 'tasks' ? (
                <Tasks
                  state={state}
                  onRun={startTaskRun}
                  onEdit={(task) => openTaskEditor(task)}
                  onDelete={deleteTask}
                  onNew={() => openTaskEditor(null)}
                />
              ) : null}
              {route === 'nas' ? <NasFiles /> : null}
              {route === 'logs' ? <Logs state={state} /> : null}
              {route === 'settings' ? <Settings /> : null}
            </div>
          </main>
        </div>
      </div>

      {editorOpen ? (
        <TaskEditor
          key={editorTask?.id ?? 'new'}
          task={editorTask}
          onClose={() => {
            setEditorOpen(false)
            setEditorTask(null)
          }}
        />
      ) : null}

      {deletePlan ? (
        <DeleteConfirmDialog
          plan={deletePlan}
          onCancel={() => setDeletePlan(null)}
          onConfirm={() => void beginRun(deletePlan)}
        />
      ) : null}

      {runPlan ? (
        <RunPanel
          plan={runPlan}
          onClose={() => {
            setRunPlan(null)
            void refresh()
          }}
          onViewLogs={() => {
            setRunPlan(null)
            setRoute('logs')
          }}
        />
      ) : null}

      {pendingConfirm ? (
        <ConfirmDialog pending={pendingConfirm} onSettled={() => setPendingConfirm(null)} />
      ) : null}

      <Toasts items={toasts} onDismiss={(id) => setToasts((items) => items.filter((item) => item.id !== id))} />
    </AppContext.Provider>
  )
}
