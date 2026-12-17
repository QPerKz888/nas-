import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } from 'electron'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type {
  AppState,
  BackendEvent,
  ConnectionConfig,
  ConnectionInfo,
  ExecuteRunInput,
  LogFilter,
  PlanResult,
  SyncPlan,
  SyncTask,
  TaskInput,
  TaskSyncState
} from '../shared/types'
import { listDisks } from './disks'
import { ensureDemoData } from './demo'
import { createAdapter } from './nas'
import type { NasAdapter } from './nas/types'
import { normalizeRemotePath } from './nas/paths'
import { AppStore } from './store'
import { buildPlan, type PlanNotice } from './sync/planner'
import { executePlan, type RunControl } from './sync/executor'

let mainWindow: BrowserWindow | null = null
let store: AppStore
let adapter: NasAdapter | null = null
let connection: ConnectionInfo | null = null

interface PlannedRun {
  plan: SyncPlan
  task: SyncTask
  state: TaskSyncState
  createdAt: number
}

interface ActiveRun extends PlannedRun {
  control: RunControl
}

const plannedRuns = new Map<string, PlannedRun>()
let activeRun: ActiveRun | null = null

function broadcast(event: BackendEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('backend:event', event)
  }
}

function currentState(): AppState {
  return store.buildState(connection)
}

function pushState(): void {
  broadcast({ type: 'state', state: currentState() })
}

function logNotice(task: SyncTask, notice: PlanNotice): void {
  store.appendLog({
    level: notice.level,
    message: notice.message,
    path: notice.path,
    taskId: task.id,
    taskName: task.name
  })
}

function requireAdapter(): NasAdapter {
  if (!adapter) throw new Error('尚未连接 NAS')
  return adapter
}

function cleanupPlannedRuns(): void {
  const cutoff = Date.now() - 10 * 60 * 1000
  for (const [id, run] of plannedRuns) {
    if (run.createdAt < cutoff) plannedRuns.delete(id)
  }
  if (plannedRuns.size > 6) {
    const sorted = [...plannedRuns.entries()].sort((a, b) => a[1].createdAt - b[1].createdAt)
    for (const [id] of sorted.slice(0, plannedRuns.size - 6)) plannedRuns.delete(id)
  }
}

async function connect(config: ConnectionConfig): Promise<{ connection: ConnectionInfo; state: AppState }> {
  if (activeRun) throw new Error('正在同步，请先等待当前任务结束')
  if (adapter) {
    await adapter.dispose().catch(() => undefined)
    adapter = null
    connection = null
    plannedRuns.clear()
  }

  const demoRoot = path.join(store.userDataDir, 'demo-nas')
  if (config.demo) {
    await ensureDemoData(store, demoRoot)
  }
  const nextAdapter = createAdapter(config, { demoRoot })
  const info = await nextAdapter.test()
  adapter = nextAdapter
  const nextConnection: ConnectionInfo = {
    protocol: config.demo ? 'local' : config.protocol,
    address: info.address,
    username: config.demo ? '演示模式' : config.username,
    connectedAt: Date.now(),
    info
  }
  connection = nextConnection
  store.setConnectionMemory({
    protocol: config.protocol,
    address: config.address,
    username: config.username
  })
  store.appendLog({
    level: 'success',
    message: config.demo
      ? '已连接演示 NAS'
      : `已连接 NAS（${config.protocol.toUpperCase()}）`
  })
  const state = currentState()
  pushState()
  return { connection: nextConnection, state }
}

async function planRun(taskId: string): Promise<PlanResult> {
  const nas = requireAdapter()
  if (activeRun) throw new Error('已有同步任务在运行，请等待完成')
  const task = store.getTask(taskId)
  if (!task) throw new Error('任务不存在')

  const state = store.getTaskState(taskId)
  const runId = randomUUID()
  const outcome = await buildPlan({
    task,
    state,
    adapter: nas,
    runId,
    now: Date.now()
  })
  store.setTaskState(taskId, outcome.state)
  for (const notice of outcome.notices) logNotice(task, notice)
  for (const [id, run] of plannedRuns) {
    if (run.task.id === taskId) plannedRuns.delete(id)
  }
  plannedRuns.set(runId, {
    plan: outcome.plan,
    task,
    state: outcome.state,
    createdAt: Date.now()
  })
  cleanupPlannedRuns()
  await store.save()
  return {
    plan: outcome.plan,
    hasChanges:
      outcome.plan.copies.length > 0 ||
      outcome.plan.deletes.length > 0 ||
      outcome.plan.conflicts.length > 0
  }
}

function startRun(input: ExecuteRunInput): void {
  const planned = plannedRuns.get(input.runId)
  if (!planned) throw new Error('同步计划已失效，请重新运行')
  if (planned.plan.requiresConfirmation && !input.confirmDeletes) {
    throw new Error('该计划包含删除操作，需要明确确认后才能执行')
  }
  if (activeRun) throw new Error('已有同步任务在运行')
  const nas = requireAdapter()
  const { plan, task, state } = planned
  const control: RunControl = { cancelled: false }
  activeRun = { ...planned, control }
  plannedRuns.delete(input.runId)

  store.appendLog({
    level: 'info',
    taskId: task.id,
    taskName: task.name,
    message: `开始同步：扫描 ${plan.scannedFiles} 个文件，复制 ${plan.totals.copyCount} 个，删除 ${plan.totals.deleteCount} 个`
  })
  pushState()

  void (async () => {
    try {
      const summary = await executePlan({
        plan,
        task,
        state,
        adapter: nas,
        control,
        log: (level, message, filePath) => {
          store.appendLog({
            level,
            message,
            path: filePath,
            taskId: task.id,
            taskName: task.name
          })
        },
        onProgress: (progress) => broadcast({ type: 'run:progress', progress }),
        onIndexDirty: () => store.setTaskState(task.id, state)
      })
      store.setTaskState(task.id, state)
      store.addRun(summary)
      store.appendLog({
        level: summary.status === 'success' ? 'success' : summary.status === 'cancelled' ? 'warn' : 'error',
        taskId: task.id,
        taskName: task.name,
        message: `同步结束：${summary.message ?? summary.status}（复制 ${summary.copied}，删除 ${summary.deleted}，失败 ${summary.failed}）`
      })
      await store.save()
      broadcast({ type: 'run:done', summary })
      pushState()
    } catch (error) {
      const message = (error as Error).message || '同步过程中出现未知错误'
      store.appendLog({
        level: 'error',
        taskId: task.id,
        taskName: task.name,
        message: `同步中断：${message}`
      })
      await store.save()
      broadcast({ type: 'run:error', runId: plan.runId, message })
      pushState()
    } finally {
      activeRun = null
    }
  })()
}

function registerIpc(): void {
  ipcMain.handle('nas:connect', async (_event, config: ConnectionConfig) => {
    try {
      const result = await connect(config)
      return { ok: true, ...result }
    } catch (error) {
      const message = (error as Error).message || '连接失败'
      store.appendLog({ level: 'error', message: `连接失败：${message}` })
      return { ok: false, error: message }
    }
  })

  ipcMain.handle('nas:disconnect', async () => {
    if (activeRun) {
      activeRun.control.cancelled = true
    }
    if (adapter) await adapter.dispose().catch(() => undefined)
    adapter = null
    connection = null
    plannedRuns.clear()
    store.appendLog({ level: 'info', message: '已断开 NAS 连接' })
    pushState()
    return currentState()
  })

  ipcMain.handle('app:getState', () => currentState())
  ipcMain.handle('app:listDisks', () => listDisks())

  ipcMain.handle('app:pickFolder', async () => {
    if (!mainWindow) return null
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择要同步的本机文件夹',
      buttonLabel: '作为同步源',
      properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  ipcMain.handle('nas:browse', async (_event, remotePath: string) => {
    const nas = requireAdapter()
    return nas.listDir(normalizeRemotePath(remotePath))
  })

  ipcMain.handle('nas:createFolder', async (_event, remotePath: string) => {
    const nas = requireAdapter()
    const normalized = normalizeRemotePath(remotePath)
    if (normalized === '/') throw new Error('无法在根目录创建同名文件夹')
    await nas.mkdir(normalized)
    const entry = await nas.stat(normalized)
    if (!entry) throw new Error('目录创建后未能读取')
    return entry
  })

  ipcMain.handle('task:save', async (_event, input: TaskInput) => {
    await store.upsertTask(input)
    const state = currentState()
    pushState()
    return state
  })

  ipcMain.handle('task:delete', async (_event, taskId: string) => {
    if (activeRun?.task.id === taskId) throw new Error('该任务正在同步，无法删除')
    await store.removeTask(taskId)
    const state = currentState()
    pushState()
    return state
  })

  ipcMain.handle('sync:plan', async (_event, taskId: string) => planRun(taskId))

  ipcMain.handle('sync:execute', async (_event, input: ExecuteRunInput) => {
    startRun(input)
  })

  ipcMain.handle('sync:cancel', (_event, runId: string) => {
    if (activeRun && activeRun.plan.runId === runId) {
      activeRun.control.cancelled = true
      return true
    }
    return false
  })

  ipcMain.handle('logs:get', async (_event, filter: LogFilter) => store.getLogs(filter ?? {}))

  ipcMain.handle('logs:openFolder', async () => {
    await shell.openPath(store.logsDir)
  })
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1120,
    minHeight: 720,
    show: false,
    backgroundColor: '#141312',
    autoHideMenuBar: true,
    title: '安仓',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const current = mainWindow?.webContents.getURL()
    if (current && !url.startsWith(current.split('#')[0])) {
      event.preventDefault()
    }
  })

  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) {
    void mainWindow.loadURL(devUrl)
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

app.whenReady().then(async () => {
  nativeTheme.themeSource = 'dark'
  store = new AppStore(app.getPath('userData'))
  await store.load()
  registerIpc()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  activeRun = null
  void adapter?.dispose()
  void store?.save()
})
