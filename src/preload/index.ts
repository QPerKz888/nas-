import { contextBridge, ipcRenderer } from 'electron'
import type {
  BackendApi,
  BackendEvent,
  ConnectionConfig,
  ExecuteRunInput,
  LogFilter,
  TaskInput
} from '../shared/types'

function cleanError(error: unknown): Error {
  const raw = error instanceof Error ? error.message : String(error)
  const message = raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '')
  return new Error(message)
}

async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  try {
    return (await ipcRenderer.invoke(channel, ...args)) as T
  } catch (error) {
    throw cleanError(error)
  }
}

const api: BackendApi = {
  platform: process.platform,
  isMock: false,
  connect: (config: ConnectionConfig) => invoke('nas:connect', config),
  disconnect: () => invoke('nas:disconnect'),
  getState: () => invoke('app:getState'),
  listDisks: () => invoke('app:listDisks'),
  pickFolder: () => invoke('app:pickFolder'),
  browseRemote: (path: string) => invoke('nas:browse', path),
  createRemoteFolder: (path: string) => invoke('nas:createFolder', path),
  saveTask: (input: TaskInput) => invoke('task:save', input),
  deleteTask: (taskId: string) => invoke('task:delete', taskId),
  planRun: (taskId: string) => invoke('sync:plan', taskId),
  executeRun: (input: ExecuteRunInput) => invoke('sync:execute', input),
  cancelRun: (runId: string) => invoke('sync:cancel', runId),
  getLogs: (filter?: LogFilter) => invoke('logs:get', filter ?? {}),
  openLogFolder: () => invoke('logs:openFolder'),
  onEvent: (listener: (event: BackendEvent) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: BackendEvent): void => {
      listener(payload)
    }
    ipcRenderer.on('backend:event', handler)
    return () => {
      ipcRenderer.removeListener('backend:event', handler)
    }
  }
}

contextBridge.exposeInMainWorld('ancang', api)
