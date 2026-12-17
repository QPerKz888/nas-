/** 主进程、预加载脚本与渲染层共享的数据契约。 */

export type NasProtocol = 'webdav' | 'sftp' | 'local'

/** 三种同步策略。 */
export type SyncMode = 'sync-only' | 'delete-follow' | 'grace-delete'

/** 发生冲突（两边都改过）时的处理方式。 */
export type ConflictPolicy = 'local-wins' | 'skip'

export type LogLevel = 'info' | 'success' | 'warn' | 'error'

export type RunStatus = 'running' | 'success' | 'partial' | 'failed' | 'cancelled'

export type RunPhase = 'planning' | 'copying' | 'deleting' | 'verifying' | 'done'

export interface ConnectionConfig {
  protocol: NasProtocol
  /** WebDAV 为 http(s) 地址，SFTP 为 host[:port][/path]，本机目录为绝对路径。 */
  address: string
  username: string
  password: string
  /** 演示模式：使用应用数据目录内的示例 NAS，忽略地址与凭据。 */
  demo?: boolean
}

export interface NasInfo {
  protocol: NasProtocol
  address: string
  /** 界面中展示的根路径，例如 /家庭备份。 */
  rootLabel: string
  totalBytes?: number
  freeBytes?: number
}

export interface ConnectionInfo {
  protocol: NasProtocol
  address: string
  username: string
  connectedAt: number
  info: NasInfo
}

export interface ConnectionMemory {
  protocol: NasProtocol
  address: string
  username: string
}

export interface RemoteEntry {
  name: string
  /** 以 / 开头的虚拟绝对路径。 */
  path: string
  type: 'file' | 'dir'
  size: number
  mtimeMs: number
}

export interface DiskInfo {
  path: string
  label: string
  totalBytes: number
  freeBytes: number
  kind: string
}

export interface SyncTask {
  id: string
  name: string
  /** 本机磁盘或文件夹的绝对路径。 */
  sources: string[]
  /** 同步源到 NAS 子目录名的稳定映射，避免调整源顺序后路径漂移。 */
  sourceAliases?: Record<string, string>
  /** NAS 目标目录（虚拟绝对路径）。 */
  targetDir: string
  mode: SyncMode
  conflictPolicy: ConflictPolicy
  /** 稳态跟随删除的观察期，默认 7 天。 */
  graceDays: number
  /** 复制完成后下载远端内容做 SHA-256 校验，默认只校验大小。 */
  verifyHash: boolean
  createdAt: number
  updatedAt: number
  lastRunAt?: number
}

export type TaskInput = Omit<
  SyncTask,
  'id' | 'createdAt' | 'updatedAt' | 'lastRunAt'
> & {
  id?: string
}

export interface IndexEntry {
  key: string
  sourcePath: string
  remotePath: string
  sourceSize: number
  sourceMtimeMs: number
  remoteSize: number
  remoteMtimeMs: number
}

export interface TaskSyncState {
  index: Record<string, IndexEntry>
  pending: PendingDeletion[]
  lastRun?: RunSummary
}

export type DeleteReason = 'delete-follow' | 'grace-expired'

export interface DeleteAction {
  key: string
  remotePath: string
  sourcePath: string
  size: number
  reason: DeleteReason
}

export interface PendingDeletion {
  key: string
  remotePath: string
  sourcePath: string
  size: number
  deletedAt: number
  taskId: string
  taskName: string
  graceDays: number
}

export interface CopyAction {
  key: string
  sourcePath: string
  remotePath: string
  size: number
  kind: 'new' | 'updated' | 'conflict-local-wins'
}

export interface ConflictItem {
  key: string
  remotePath: string
  sourcePath: string
  localSize: number
  remoteSize: number
  resolution: 'overwritten' | 'skipped'
}

export interface PlanTotals {
  copyCount: number
  copyBytes: number
  deleteCount: number
  deleteBytes: number
  conflictCount: number
  keptRemoteCount: number
}

export interface SyncPlan {
  runId: string
  taskId: string
  taskName: string
  mode: SyncMode
  targetDir: string
  createdAt: number
  copies: CopyAction[]
  deletes: DeleteAction[]
  conflicts: ConflictItem[]
  /** 计划生成后的完整观察列表。 */
  pending: PendingDeletion[]
  scannedFiles: number
  ignoredFiles: number
  totals: PlanTotals
  requiresConfirmation: boolean
}

export interface PlanResult {
  plan: SyncPlan
  hasChanges: boolean
}

export interface RunSummary {
  id: string
  taskId: string
  taskName: string
  startedAt: number
  finishedAt: number
  status: RunStatus
  copied: number
  copiedBytes: number
  deleted: number
  deletedBytes: number
  failed: number
  conflicts: number
  scanned: number
  message?: string
}

export interface LogEntry {
  id: string
  time: number
  level: LogLevel
  taskId?: string
  taskName?: string
  message: string
  path?: string
}

export interface AppSettings {
  defaultGraceDays: number
  logRetentionDays: number
  /** 界面中显示的日志条数上限。 */
  logViewLimit: number
}

export interface AppStats {
  taskCount: number
  lastRunAt?: number
  pendingCount: number
  dueSoonCount: number
  syncedBytes: number
}

export interface AppState {
  connection: ConnectionInfo | null
  lastConnection: ConnectionMemory | null
  tasks: SyncTask[]
  runs: RunSummary[]
  pending: PendingDeletion[]
  logs: LogEntry[]
  stats: AppStats
  settings: AppSettings
  platform: string
  hasDemoData: boolean
}

export interface ProgressEvent {
  runId: string
  phase: RunPhase
  /** 当前处理的文件路径。 */
  current?: string
  /** 已完成的动作数（复制 + 删除）。 */
  done: number
  total: number
  copied: number
  copiedBytes: number
  deleted: number
  failed: number
  bytesTotal: number
  bytesDone: number
  speedBytesPerSec: number
  startedAt: number
}

export type BackendEvent =
  | { type: 'state'; state: AppState }
  | { type: 'run:progress'; progress: ProgressEvent }
  | { type: 'run:done'; summary: RunSummary }
  | { type: 'run:error'; runId: string; message: string }

export interface ConnectResult {
  ok: boolean
  connection?: ConnectionInfo
  state?: AppState
  error?: string
}

export interface ExecuteRunInput {
  runId: string
  /** 计划中包含删除时必须为 true，由删除确认弹窗显式传入。 */
  confirmDeletes: boolean
}

export interface LogFilter {
  taskId?: string
  level?: LogLevel | 'all'
  query?: string
  limit?: number
}

export interface BackendApi {
  platform: string
  isMock: boolean
  connect(config: ConnectionConfig): Promise<ConnectResult>
  disconnect(): Promise<AppState>
  getState(): Promise<AppState>
  listDisks(): Promise<DiskInfo[]>
  pickFolder(): Promise<string | null>
  browseRemote(path: string): Promise<RemoteEntry[]>
  createRemoteFolder(path: string): Promise<RemoteEntry>
  saveTask(input: TaskInput): Promise<AppState>
  deleteTask(taskId: string): Promise<AppState>
  planRun(taskId: string): Promise<PlanResult>
  executeRun(input: ExecuteRunInput): Promise<void>
  cancelRun(runId: string): Promise<void>
  getLogs(filter?: LogFilter): Promise<LogEntry[]>
  openLogFolder(): Promise<void>
  onEvent(listener: (event: BackendEvent) => void): () => void
}

export const MODE_LABEL: Record<SyncMode, string> = {
  'sync-only': '仅同步',
  'delete-follow': '删除跟随',
  'grace-delete': '稳态跟随删除'
}

export const MODE_DESCRIPTION: Record<SyncMode, string> = {
  'sync-only': '复制新增与修改的文件，从不删除 NAS 上已有的内容。',
  'delete-follow': '本机删除文件后，下次同步时删除 NAS 上对应的文件。',
  'grace-delete': '本机删除后进入观察期，超过观察期仍未恢复才删除 NAS 对应文件。'
}

export const PROTOCOL_LABEL: Record<NasProtocol, string> = {
  webdav: 'WebDAV',
  sftp: 'SFTP',
  local: '本机目录'
}
