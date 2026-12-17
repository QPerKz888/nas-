import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type {
  AppSettings,
  AppState,
  ConnectionInfo,
  ConnectionMemory,
  LogEntry,
  LogFilter,
  LogLevel,
  PendingDeletion,
  RunSummary,
  SyncTask,
  TaskInput,
  TaskSyncState
} from '../shared/types'
import { assignSourceAliases, isInsidePath, normalizeRemotePath } from './nas/paths'

interface PersistedData {
  version: number
  lastConnection: ConnectionMemory | null
  tasks: SyncTask[]
  taskStates: Record<string, TaskSyncState>
  runs: RunSummary[]
  settings: AppSettings
  demoSeeded: boolean
}

const DEFAULT_SETTINGS: AppSettings = {
  defaultGraceDays: 7,
  logRetentionDays: 30,
  logViewLimit: 400
}

const MAX_RUNS = 80
const MAX_MEMORY_LOGS = 300
const MAX_LOG_SIZE = 4 * 1024 * 1024

function emptyState(): TaskSyncState {
  return { index: {}, pending: [] }
}

function sanitizeMessage(message: string): string {
  return message
    .replace(/\r?\n/g, ' ')
    .replace(/password\s*[=:]\s*\S+/gi, 'password=***')
    .replace(/(authorization:\s*basic\s+)\S+/gi, '$1***')
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^/\s@]+@/gi, '$1***@')
    .slice(0, 2000)
}

function isAbsoluteLocalPath(input: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(input) || input.startsWith('/') || /^\\\\[^\\]+\\/.test(input)
}

export class AppStore {
  readonly userDataDir: string
  readonly logsDir: string
  private readonly dataFile: string
  private readonly logFile: string
  private data: PersistedData = {
    version: 1,
    lastConnection: null,
    tasks: [],
    taskStates: {},
    runs: [],
    settings: DEFAULT_SETTINGS,
    demoSeeded: false
  }
  private logs: LogEntry[] = []
  private saveTimer?: NodeJS.Timeout
  private saveChain: Promise<void> = Promise.resolve()
  private logChain: Promise<void> = Promise.resolve()
  private logSize = 0

  constructor(userDataDir: string) {
    this.userDataDir = userDataDir
    this.logsDir = path.join(userDataDir, 'logs')
    this.dataFile = path.join(userDataDir, 'ancang.json')
    this.logFile = path.join(this.logsDir, 'sync.jsonl')
  }

  async load(): Promise<void> {
    await fs.mkdir(this.logsDir, { recursive: true })
    try {
      const raw = await fs.readFile(this.dataFile, 'utf8')
      const parsed = JSON.parse(raw) as Partial<PersistedData>
      this.data = {
        version: 1,
        lastConnection: parsed.lastConnection ?? null,
        tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
        taskStates: parsed.taskStates ?? {},
        runs: Array.isArray(parsed.runs) ? parsed.runs : [],
        settings: { ...DEFAULT_SETTINGS, ...(parsed.settings ?? {}) },
        demoSeeded: Boolean(parsed.demoSeeded)
      }
    } catch {
      // 首次启动或文件损坏时使用空数据
    }
    for (const task of this.data.tasks) {
      if (!this.data.taskStates[task.id]) this.data.taskStates[task.id] = emptyState()
    }
    await this.loadRecentLogs()
    try {
      const stat = await fs.stat(this.logFile)
      this.logSize = stat.size
    } catch {
      this.logSize = 0
    }
  }

  private async loadRecentLogs(): Promise<void> {
    try {
      const raw = await fs.readFile(this.logFile, 'utf8')
      const lines = raw.trim().split('\n').slice(-MAX_MEMORY_LOGS)
      const entries: LogEntry[] = []
      for (const line of lines) {
        try {
          entries.push(JSON.parse(line) as LogEntry)
        } catch {
          // 跳过损坏的行
        }
      }
      this.logs = entries
    } catch {
      this.logs = []
    }
  }

  private async writeData(): Promise<void> {
    const payload = JSON.stringify(this.data, null, 2)
    const tmp = `${this.dataFile}.tmp`
    await fs.mkdir(path.dirname(this.dataFile), { recursive: true })
    await fs.writeFile(tmp, payload, 'utf8')
    await fs.rename(tmp, this.dataFile)
  }

  scheduleSave(delay = 300): void {
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined
      void this.save()
    }, delay)
  }

  async save(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer)
      this.saveTimer = undefined
    }
    this.saveChain = this.saveChain.then(() => this.writeData()).catch(() => undefined)
    await this.saveChain
  }

  get settings(): AppSettings {
    return this.data.settings
  }

  get tasks(): SyncTask[] {
    return this.data.tasks
  }

  get runs(): RunSummary[] {
    return this.data.runs
  }

  get demoSeeded(): boolean {
    return this.data.demoSeeded
  }

  markDemoSeeded(): void {
    this.data.demoSeeded = true
    this.scheduleSave()
  }

  get lastConnection(): ConnectionMemory | null {
    return this.data.lastConnection
  }

  setConnectionMemory(memory: ConnectionMemory | null): void {
    this.data.lastConnection = memory
    this.scheduleSave(0)
  }

  getTask(taskId: string): SyncTask | undefined {
    return this.data.tasks.find((task) => task.id === taskId)
  }

  getTaskState(taskId: string): TaskSyncState {
    if (!this.data.taskStates[taskId]) this.data.taskStates[taskId] = emptyState()
    return this.data.taskStates[taskId]
  }

  setTaskState(taskId: string, state: TaskSyncState): void {
    this.data.taskStates[taskId] = state
    this.scheduleSave(600)
  }

  async upsertTask(input: TaskInput): Promise<SyncTask> {
    const name = (input.name || '').trim()
    if (!name) throw new Error('请填写任务名称')
    if (name.length > 40) throw new Error('任务名称不超过 40 个字符')
    const sources = [...new Set(input.sources.map((item) => item.trim()).filter(Boolean))]
    if (sources.length === 0) throw new Error('请至少选择一个同步源')
    for (const source of sources) {
      if (!isAbsoluteLocalPath(source)) throw new Error(`同步源路径不合法：${source}`)
    }
    for (const source of sources) {
      for (const other of sources) {
        if (source !== other && isInsidePath(source, other)) {
          throw new Error('同步源之间存在包含关系，请只保留范围更大的那个')
        }
      }
    }
    if (!input.targetDir || !input.targetDir.startsWith('/')) {
      throw new Error('请选择 NAS 目标目录')
    }
    const mode = input.mode
    if (!['sync-only', 'delete-follow', 'grace-delete'].includes(mode)) {
      throw new Error('同步策略无效')
    }
    const graceDays =
      mode === 'grace-delete'
        ? Math.min(90, Math.max(1, Math.round(Number(input.graceDays) || this.data.settings.defaultGraceDays)))
        : Math.min(90, Math.max(1, Math.round(Number(input.graceDays) || 7)))
    const now = Date.now()
    const existing = input.id ? this.getTask(input.id) : undefined
    const task: SyncTask = {
      id: existing?.id ?? randomUUID(),
      name,
      sources,
      sourceAliases: assignSourceAliases(sources, existing?.sourceAliases),
      targetDir: normalizeRemotePath(input.targetDir),
      mode,
      conflictPolicy: input.conflictPolicy === 'skip' ? 'skip' : 'local-wins',
      graceDays,
      verifyHash: Boolean(input.verifyHash),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      lastRunAt: existing?.lastRunAt
    }

    if (existing) {
      const targetChanged = existing.targetDir !== task.targetDir
      const sourcesChanged =
        existing.sources.length !== task.sources.length ||
        existing.sources.some((source) => !task.sources.includes(source))
      if (targetChanged || sourcesChanged) {
        this.setTaskState(task.id, { ...this.getTaskState(task.id), index: {}, pending: [] })
        this.appendLog({
          level: 'info',
          taskId: task.id,
          taskName: task.name,
          message:
            '目标目录或同步源已变化，同步基线已重置；NAS 上已有文件不会被自动删除'
        })
      }
      this.data.tasks = this.data.tasks.map((item) => (item.id === task.id ? task : item))
    } else {
      this.data.tasks.push(task)
      this.data.taskStates[task.id] = emptyState()
    }
    await this.save()
    return task
  }

  async removeTask(taskId: string): Promise<void> {
    const task = this.getTask(taskId)
    this.data.tasks = this.data.tasks.filter((item) => item.id !== taskId)
    delete this.data.taskStates[taskId]
    if (task) {
      this.appendLog({
        level: 'warn',
        taskId,
        taskName: task.name,
        message: '任务已删除，NAS 上的文件保持原样'
      })
    }
    await this.save()
  }

  addRun(summary: RunSummary): void {
    this.data.runs = [summary, ...this.data.runs].slice(0, MAX_RUNS)
    const task = this.getTask(summary.taskId)
    if (task) task.lastRunAt = Math.max(task.lastRunAt ?? 0, summary.finishedAt)
    this.scheduleSave(100)
  }

  setDemoSeeded(): void {
    this.data.demoSeeded = true
    this.scheduleSave(0)
  }

  appendLog(input: {
    level: LogLevel
    message: string
    taskId?: string
    taskName?: string
    path?: string
    time?: number
  }): LogEntry {
    const entry: LogEntry = {
      id: randomUUID(),
      time: input.time ?? Date.now(),
      level: input.level,
      taskId: input.taskId,
      taskName: input.taskName,
      message: sanitizeMessage(input.message),
      path: input.path
    }
    this.logs.push(entry)
    if (this.logs.length > MAX_MEMORY_LOGS) this.logs = this.logs.slice(-MAX_MEMORY_LOGS)
    this.writeLogLine(entry)
    return entry
  }

  private writeLogLine(entry: LogEntry): void {
    const line = JSON.stringify(entry) + '\n'
    const buffer = Buffer.byteLength(line)
    this.logChain = this.logChain
      .then(async () => {
        if (this.logSize + buffer > MAX_LOG_SIZE) {
          await fs.rename(this.logFile, `${this.logFile}.1`).catch(() => undefined)
          this.logSize = 0
        }
        await fs.appendFile(this.logFile, line, 'utf8')
        this.logSize += buffer
      })
      .catch(() => undefined)
  }

  async getLogs(filter: LogFilter = {}): Promise<LogEntry[]> {
    const limit = Math.min(2000, Math.max(1, filter.limit ?? this.data.settings.logViewLimit))
    let entries: LogEntry[] = []
    try {
      const raw = await fs.readFile(this.logFile, 'utf8')
      const lines = raw.trim().split('\n')
      for (let index = lines.length - 1; index >= 0 && entries.length < limit * 2; index -= 1) {
        const line = lines[index]
        if (!line) continue
        try {
          entries.push(JSON.parse(line) as LogEntry)
        } catch {
          // 忽略损坏行
        }
      }
    } catch {
      entries = [...this.logs].reverse()
    }
    entries.reverse()
    if (filter.taskId) entries = entries.filter((entry) => entry.taskId === filter.taskId)
    if (filter.level && filter.level !== 'all') {
      entries = entries.filter((entry) => entry.level === filter.level)
    }
    if (filter.query) {
      const query = filter.query.toLowerCase()
      entries = entries.filter(
        (entry) =>
          entry.message.toLowerCase().includes(query) ||
          (entry.path ?? '').toLowerCase().includes(query)
      )
    }
    return entries.slice(-limit)
  }

  buildState(connection: ConnectionInfo | null): AppState {
    const pending: PendingDeletion[] = []
    for (const task of this.data.tasks) {
      const state = this.getTaskState(task.id)
      for (const item of state.pending) {
        pending.push({ ...item, taskId: task.id, taskName: task.name, graceDays: task.graceDays })
      }
    }
    pending.sort((a, b) => a.deletedAt - b.deletedAt)
    const now = Date.now()
    const lastRunAt = this.data.runs.reduce(
      (latest, run) => Math.max(latest, run.finishedAt),
      0
    )
    const syncedBytes = this.data.runs
      .filter((run) => now - run.finishedAt <= 7 * 24 * 60 * 60 * 1000)
      .reduce((sum, run) => sum + run.copiedBytes, 0)
    const dueSoonCount = pending.filter(
      (item) => item.deletedAt + item.graceDays * 24 * 60 * 60 * 1000 <= now + 24 * 60 * 60 * 1000
    ).length
    return {
      connection,
      lastConnection: this.data.lastConnection,
      tasks: [...this.data.tasks].sort((a, b) => a.createdAt - b.createdAt),
      runs: [...this.data.runs].sort((a, b) => b.finishedAt - a.finishedAt),
      pending,
      logs: this.logs.slice(-120),
      stats: {
        taskCount: this.data.tasks.length,
        lastRunAt: lastRunAt || undefined,
        pendingCount: pending.length,
        dueSoonCount,
        syncedBytes
      },
      settings: this.data.settings,
      platform: process.platform,
      hasDemoData: this.data.demoSeeded
    }
  }
}
