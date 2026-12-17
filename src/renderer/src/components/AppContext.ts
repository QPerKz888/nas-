import { createContext, useContext } from 'react'
import type { AppState, BackendApi, SyncPlan, SyncTask } from '../../../shared/types'

export type Route = 'overview' | 'tasks' | 'nas' | 'logs' | 'settings'

export interface ConfirmOptions {
  title: string
  description?: string
  confirmLabel?: string
  cancelLabel?: string
  tone?: 'primary' | 'danger'
  /** 非空时要求用户勾选确认后才能继续。 */
  acknowledge?: string
  /** 额外的明细内容。 */
  details?: Array<{ label: string; value: string; muted?: boolean }>
}

export interface AppContextValue {
  backend: BackendApi
  state: AppState
  isMock: boolean
  notify: (message: string, tone?: 'info' | 'success' | 'error') => void
  confirm: (options: ConfirmOptions) => Promise<boolean>
  navigate: (route: Route) => void
  refresh: () => Promise<void>
  openTaskEditor: (task?: SyncTask | null) => void
  startTaskRun: (task: SyncTask) => Promise<void>
  runPlan: (plan: SyncPlan) => Promise<void>
}

export const AppContext = createContext<AppContextValue | null>(null)

export function useApp(): AppContextValue {
  const value = useContext(AppContext)
  if (!value) throw new Error('AppContext 尚未初始化')
  return value
}
