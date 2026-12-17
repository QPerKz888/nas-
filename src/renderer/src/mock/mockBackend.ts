import type {
  AppState,
  BackendApi,
  BackendEvent,
  ConnectResult,
  ConnectionConfig,
  ConnectionInfo,
  ConnectionMemory,
  DeleteAction,
  DiskInfo,
  ExecuteRunInput,
  IndexEntry,
  LogEntry,
  LogFilter,
  LogLevel,
  NasInfo,
  PendingDeletion,
  PlanResult,
  ProgressEvent,
  RemoteEntry,
  RunSummary,
  SyncPlan,
  SyncTask,
  TaskInput,
  TaskSyncState
} from '../../../shared/types'
import { basename, formatBytes, joinRemotePath, sourceAlias } from '../lib/format'

const DAY = 24 * 60 * 60 * 1000
const HOUR = 60 * 60 * 1000

interface MockRemoteNode {
  path: string
  type: 'file' | 'dir'
  size: number
  mtimeMs: number
}

interface MockSourceFile {
  rel: string
  size: number
  mtimeMs: number
}

interface PlannedMock {
  plan: SyncPlan
  task: SyncTask
  state: TaskSyncState
}

type Listener = (event: BackendEvent) => void

function sleep(ms: number, isCancelled?: () => boolean): Promise<boolean> {
  return new Promise((resolve) => {
    const started = Date.now()
    const tick = (): void => {
      if (isCancelled?.()) {
        resolve(false)
        return
      }
      if (Date.now() - started >= ms) {
        resolve(true)
        return
      }
      setTimeout(tick, Math.min(80, ms))
    }
    tick()
  })
}

function nowMinus(ms: number): number {
  return Date.now() - ms
}

function logEntry(
  level: LogLevel,
  message: string,
  options: { taskId?: string; taskName?: string; path?: string; time?: number } = {}
): LogEntry {
  return {
    id: crypto.randomUUID(),
    time: options.time ?? Date.now(),
    level,
    taskId: options.taskId,
    taskName: options.taskName,
    message,
    path: options.path
  }
}

/** 浏览器预览使用的内存 NAS，接口与 Electron 主进程保持一致。 */
export function createMockBackend(): BackendApi {
  const remote: MockRemoteNode[] = []
  const listeners = new Set<Listener>()
  const planned = new Map<string, PlannedMock>()
  let active:
    | {
        plan: SyncPlan
        task: SyncTask
        state: TaskSyncState
        cancelled: boolean
      }
    | undefined
  let connection: ConnectionInfo | null = null
  let tasks: SyncTask[] = []
  let runs: RunSummary[] = []
  let logs: LogEntry[] = []
  const states = new Map<string, TaskSyncState>()
  let lastConnection: ConnectionMemory | null = {
    protocol: 'webdav',
    address: 'https://nas.home.lan:5006/backup',
    username: 'linmo'
  }

  const sourceTrees: Record<string, MockSourceFile[]> = {
    'D:\\照片库': [
      { rel: '2026-09/IMG_3121.JPG', size: 862_000, mtimeMs: nowMinus(42 * DAY) },
      { rel: '2026-09/IMG_3122.JPG', size: 918_000, mtimeMs: nowMinus(41 * DAY) },
      { rel: '2026-10/IMG_3410.JPG', size: 795_000, mtimeMs: nowMinus(1 * DAY) },
      { rel: '2026-11/IMG_3801.JPG', size: 1_130_000, mtimeMs: nowMinus(3 * DAY) },
      { rel: '2026-11/IMG_3802.JPG', size: 980_000, mtimeMs: nowMinus(3 * DAY) },
      { rel: '2026-12/雪后阳台.mp4', size: 2_460_000, mtimeMs: nowMinus(2 * DAY) }
    ],
    'D:\\照片库\\2026-12': [
      { rel: '跨年晚餐.JPG', size: 1_420_000, mtimeMs: nowMinus(5 * HOUR) },
      { rel: '跨年晚餐-2.JPG', size: 1_380_000, mtimeMs: nowMinus(5 * HOUR) }
    ],
    'C:\\Users\\林默\\Documents': [
      { rel: '合同/2026-租房合同.pdf', size: 420_000, mtimeMs: nowMinus(35 * DAY) },
      { rel: '笔记/读书笔记.md', size: 18_000, mtimeMs: nowMinus(12 * DAY) },
      { rel: '笔记/家用 NAS 选购.md', size: 9_400, mtimeMs: nowMinus(4 * DAY) },
      { rel: '设计/安仓图标.afdesign', size: 2_200_000, mtimeMs: nowMinus(2 * DAY) }
    ],
    'E:\\工作资料': [
      { rel: '项目 A/方案.docx', size: 328_000, mtimeMs: nowMinus(8 * DAY) },
      { rel: '项目 A/预算.xlsx', size: 164_000, mtimeMs: nowMinus(6 * DAY) },
      { rel: '会议记录.md', size: 7_200, mtimeMs: nowMinus(3 * HOUR) }
    ]
  }

  const disks: DiskInfo[] = [
    { path: 'C:\\', label: 'C 盘 · 系统', totalBytes: 512 * 1024 ** 3, freeBytes: 118 * 1024 ** 3, kind: '本机磁盘' },
    { path: 'D:\\', label: 'D 盘 · 照片', totalBytes: 2048 * 1024 ** 3, freeBytes: 1100 * 1024 ** 3, kind: '本机磁盘' },
    { path: 'E:\\', label: 'E 盘 · 工作', totalBytes: 1024 * 1024 ** 3, freeBytes: 420 * 1024 ** 3, kind: '本机磁盘' }
  ]

  function addRemote(path: string, type: 'file' | 'dir', size = 0, mtimeMs = Date.now()): void {
    if (remote.some((node) => node.path === path)) return
    remote.push({ path, type, size, mtimeMs })
  }

  function ensureRemoteDir(path: string, mtimeMs = Date.now()): void {
    const segments = path.split('/').filter(Boolean)
    let current = ''
    for (const segment of segments) {
      current += `/${segment}`
      addRemote(current, 'dir', 0, mtimeMs)
    }
  }

  function seedDirAge(path: string): number {
    return nowMinus((90 + ((path.length * 7 + path.charCodeAt(path.length - 1)) % 240)) * DAY)
  }

  function addRemoteFile(path: string, size: number, ageDays: number): void {
    const parent = path.slice(0, path.lastIndexOf('/')) || '/'
    ensureRemoteDir(parent, seedDirAge(parent))
    remote.push({ path, type: 'file', size, mtimeMs: nowMinus(ageDays * DAY) })
  }

  function seedData(): void {
    addRemote('/', 'dir', 0, nowMinus(365 * DAY))
    const remoteFiles: Array<[string, number, number]> = [
      ['/家庭备份/照片库/2026-09/IMG_3121.JPG', 862_000, 42],
      ['/家庭备份/照片库/2026-09/IMG_3122.JPG', 918_000, 41],
      ['/家庭备份/照片库/2026-10/IMG_3410.JPG', 780_000, 20],
      ['/家庭备份/照片库/2019/春节合影.JPG', 1_240_000, 380],
      ['/家庭备份/照片库/2020/旧手机导出/IMG_0088.JPG', 640_000, 300],
      ['/家庭备份/照片库/精选/封面.JPG', 1_560_000, 60],
      ['/家庭备份/文档与设计稿/合同/2026-租房合同.pdf', 420_000, 35],
      ['/家庭备份/文档与设计稿/笔记/读书笔记.md', 18_000, 12],
      ['/家庭备份/文档与设计稿/归档/2024-总结.pdf', 310_000, 200],
      ['/家庭备份/工作资料/项目 A/方案.docx', 328_000, 8],
      ['/家庭备份/工作资料/项目 A/预算.xlsx', 164_000, 6],
      ['/家庭备份/工作资料/旧版/交接说明.txt', 12_000, 150],
      ['/电影/星际穿越.mkv', 8_400_000_000, 800],
      ['/电影/海街日记.mkv', 4_100_000_000, 600],
      ['/软件/群晖助手.dmg', 86_000_000, 240]
    ]
    for (const [path, size, age] of remoteFiles) addRemoteFile(path, size, age)
    ensureRemoteDir('/家庭备份/照片库/2026-11', seedDirAge('/家庭备份/照片库/2026-11'))
    ensureRemoteDir('/家庭备份/照片库/2026-12', seedDirAge('/家庭备份/照片库/2026-12'))
    ensureRemoteDir('/家庭备份/文档与设计稿/设计', seedDirAge('/家庭备份/文档与设计稿/设计'))
    ensureRemoteDir('/照片导入', seedDirAge('/照片导入'))
  }

  function pendingFor(
    task: SyncTask,
    key: string,
    remotePath: string,
    sourcePath: string,
    size: number,
    daysAgo: number
  ): PendingDeletion {
    return {
      key,
      remotePath,
      sourcePath,
      size,
      deletedAt: nowMinus(daysAgo * DAY),
      taskId: task.id,
      taskName: task.name,
      graceDays: task.graceDays
    }
  }

  function seedTasks(): void {
    const photoTask: SyncTask = {
      id: 'task-photos',
      name: '照片库',
      sources: ['D:\\照片库'],
      sourceAliases: { 'D:\\照片库': '照片库' },
      targetDir: '/家庭备份',
      mode: 'grace-delete',
      conflictPolicy: 'local-wins',
      graceDays: 7,
      verifyHash: false,
      createdAt: nowMinus(90 * DAY),
      updatedAt: nowMinus(30 * DAY),
      lastRunAt: nowMinus(2 * HOUR)
    }
    const docsTask: SyncTask = {
      id: 'task-docs',
      name: '文档与设计稿',
      sources: ['C:\\Users\\林默\\Documents'],
      sourceAliases: { 'C:\\Users\\林默\\Documents': '文档与设计稿' },
      targetDir: '/家庭备份',
      mode: 'sync-only',
      conflictPolicy: 'skip',
      graceDays: 7,
      verifyHash: true,
      createdAt: nowMinus(70 * DAY),
      updatedAt: nowMinus(20 * DAY),
      lastRunAt: nowMinus(26 * HOUR)
    }
    const workTask: SyncTask = {
      id: 'task-work',
      name: '工作资料',
      sources: ['E:\\工作资料'],
      sourceAliases: { 'E:\\工作资料': '工作资料' },
      targetDir: '/家庭备份',
      mode: 'delete-follow',
      conflictPolicy: 'local-wins',
      graceDays: 7,
      verifyHash: false,
      createdAt: nowMinus(45 * DAY),
      updatedAt: nowMinus(10 * DAY),
      lastRunAt: nowMinus(3 * DAY)
    }
    tasks = [photoTask, docsTask, workTask]

    const photoIndex: Record<string, IndexEntry> = {}
    const photoSynced: Array<[string, string, number]> = [
      ['2026-09/IMG_3121.JPG', '/家庭备份/照片库/2026-09/IMG_3121.JPG', 42],
      ['2026-09/IMG_3122.JPG', '/家庭备份/照片库/2026-09/IMG_3122.JPG', 41],
      ['2026-10/IMG_3410.JPG', '/家庭备份/照片库/2026-10/IMG_3410.JPG', 20]
    ]
    for (const [rel, remotePath] of photoSynced) {
      const source = sourceTrees['D:\\照片库'].find((file) => file.rel === rel)
      const node = remote.find((item) => item.path === remotePath)
      if (!source || !node) continue
      const key = `照片库/${rel}`
      photoIndex[key] = {
        key,
        sourcePath: `D:\\照片库\\${rel.replace(/\//g, '\\')}`,
        remotePath,
        sourceSize: source.size,
        sourceMtimeMs: source.mtimeMs,
        remoteSize: node.size,
        remoteMtimeMs: node.mtimeMs
      }
    }
    const photoPending: PendingDeletion[] = []
    const deleted: Array<[string, string, number, number]> = [
      ['2019/春节合影.JPG', '/家庭备份/照片库/2019/春节合影.JPG', 1_240_000, 8],
      ['2020/旧手机导出/IMG_0088.JPG', '/家庭备份/照片库/2020/旧手机导出/IMG_0088.JPG', 640_000, 2]
    ]
    for (const [rel, remotePath, size, days] of deleted) {
      const node = remote.find((item) => item.path === remotePath)
      if (!node) continue
      const key = `照片库/${rel}`
      photoIndex[key] = {
        key,
        sourcePath: `D:\\照片库\\${rel.replace(/\//g, '\\')}`,
        remotePath,
        sourceSize: size,
        sourceMtimeMs: nowMinus((days + 30) * DAY),
        remoteSize: node.size,
        remoteMtimeMs: node.mtimeMs
      }
      photoPending.push(
        pendingFor(photoTask, key, remotePath, `D:\\照片库\\${rel.replace(/\//g, '\\')}`, size, days)
      )
    }
    states.set(photoTask.id, { index: photoIndex, pending: photoPending })

    const docsIndex: Record<string, IndexEntry> = {}
    for (const rel of ['合同/2026-租房合同.pdf', '笔记/读书笔记.md']) {
      const remotePath = `/家庭备份/文档与设计稿/${rel}`
      const source = sourceTrees['C:\\Users\\林默\\Documents'].find((file) => file.rel === rel)
      const node = remote.find((item) => item.path === remotePath)
      if (!source || !node) continue
      const key = `文档与设计稿/${rel}`
      docsIndex[key] = {
        key,
        sourcePath: `C:\\Users\\林默\\Documents\\${rel.replace(/\//g, '\\')}`,
        remotePath,
        sourceSize: source.size,
        sourceMtimeMs: source.mtimeMs,
        remoteSize: node.size,
        remoteMtimeMs: node.mtimeMs
      }
    }
    const keptRemote = '/家庭备份/文档与设计稿/归档/2024-总结.pdf'
    const keptNode = remote.find((item) => item.path === keptRemote)
    if (keptNode) {
      docsIndex['文档与设计稿/归档/2024-总结.pdf'] = {
        key: '文档与设计稿/归档/2024-总结.pdf',
        sourcePath: 'C:\\Users\\林默\\Documents\\归档\\2024-总结.pdf',
        remotePath: keptRemote,
        sourceSize: 310_000,
        sourceMtimeMs: nowMinus(200 * DAY),
        remoteSize: keptNode.size,
        remoteMtimeMs: keptNode.mtimeMs
      }
    }
    states.set(docsTask.id, { index: docsIndex, pending: [] })

    const workIndex: Record<string, IndexEntry> = {}
    for (const rel of ['项目 A/方案.docx', '项目 A/预算.xlsx']) {
      const remotePath = `/家庭备份/工作资料/${rel}`
      const source = sourceTrees['E:\\工作资料'].find((file) => file.rel === rel)
      const node = remote.find((item) => item.path === remotePath)
      if (!source || !node) continue
      const key = `工作资料/${rel}`
      workIndex[key] = {
        key,
        sourcePath: `E:\\工作资料\\${rel.replace(/\//g, '\\')}`,
        remotePath,
        sourceSize: source.size,
        sourceMtimeMs: source.mtimeMs,
        remoteSize: node.size,
        remoteMtimeMs: node.mtimeMs
      }
    }
    const removedWork = '/家庭备份/工作资料/旧版/交接说明.txt'
    const removedNode = remote.find((item) => item.path === removedWork)
    if (removedNode) {
      const key = '工作资料/旧版/交接说明.txt'
      workIndex[key] = {
        key,
        sourcePath: 'E:\\工作资料\\旧版\\交接说明.txt',
        remotePath: removedWork,
        sourceSize: removedNode.size,
        sourceMtimeMs: nowMinus(150 * DAY),
        remoteSize: removedNode.size,
        remoteMtimeMs: removedNode.mtimeMs
      }
    }
    states.set(workTask.id, { index: workIndex, pending: [] })

    runs = [
      {
        id: 'run-1',
        taskId: photoTask.id,
        taskName: photoTask.name,
        startedAt: nowMinus(2 * HOUR + 96_000),
        finishedAt: nowMinus(2 * HOUR),
        status: 'success',
        copied: 6,
        copiedBytes: 5_840_000,
        deleted: 0,
        deletedBytes: 0,
        failed: 0,
        conflicts: 0,
        scanned: 12,
        message: '复制 6 个文件'
      },
      {
        id: 'run-2',
        taskId: docsTask.id,
        taskName: docsTask.name,
        startedAt: nowMinus(26 * HOUR + 42_000),
        finishedAt: nowMinus(26 * HOUR),
        status: 'success',
        copied: 2,
        copiedBytes: 438_000,
        deleted: 0,
        deletedBytes: 0,
        failed: 0,
        conflicts: 0,
        scanned: 4,
        message: '复制 2 个文件'
      },
      {
        id: 'run-3',
        taskId: workTask.id,
        taskName: workTask.name,
        startedAt: nowMinus(3 * DAY + 60_000),
        finishedAt: nowMinus(3 * DAY),
        status: 'partial',
        copied: 3,
        copiedBytes: 1_260_000,
        deleted: 1,
        deletedBytes: 12_000,
        failed: 1,
        conflicts: 0,
        scanned: 3,
        message: '1 个操作失败，请查看日志'
      },
      {
        id: 'run-4',
        taskId: photoTask.id,
        taskName: photoTask.name,
        startedAt: nowMinus(7 * DAY + 68_000),
        finishedAt: nowMinus(7 * DAY),
        status: 'success',
        copied: 9,
        copiedBytes: 8_240_000,
        deleted: 0,
        deletedBytes: 0,
        failed: 0,
        conflicts: 1,
        scanned: 12,
        message: '复制 9 个文件 · 1 个冲突'
      },
      {
        id: 'run-5',
        taskId: photoTask.id,
        taskName: photoTask.name,
        startedAt: nowMinus(11 * DAY + 54_000),
        finishedAt: nowMinus(11 * DAY),
        status: 'success',
        copied: 4,
        copiedBytes: 3_120_000,
        deleted: 0,
        deletedBytes: 0,
        failed: 0,
        conflicts: 0,
        scanned: 12,
        message: '复制 4 个文件'
      },
      {
        id: 'run-6',
        taskId: docsTask.id,
        taskName: docsTask.name,
        startedAt: nowMinus(5 * DAY + 28_000),
        finishedAt: nowMinus(5 * DAY),
        status: 'success',
        copied: 3,
        copiedBytes: 640_000,
        deleted: 0,
        deletedBytes: 0,
        failed: 0,
        conflicts: 0,
        scanned: 4,
        message: '复制 3 个文件'
      },
      {
        id: 'run-7',
        taskId: photoTask.id,
        taskName: photoTask.name,
        startedAt: nowMinus(9 * DAY + 74_000),
        finishedAt: nowMinus(9 * DAY),
        status: 'success',
        copied: 5,
        copiedBytes: 4_180_000,
        deleted: 0,
        deletedBytes: 0,
        failed: 0,
        conflicts: 0,
        scanned: 12,
        message: '复制 5 个文件'
      }
    ]

    logs = [
      logEntry('success', '已连接 NAS（WebDAV）', { time: nowMinus(2 * HOUR + 120_000) }),
      logEntry('info', '开始同步：扫描 12 个文件，复制 6 个，删除 0 个', {
        taskId: photoTask.id,
        taskName: photoTask.name,
        time: nowMinus(2 * HOUR + 96_000)
      }),
      logEntry('info', '已复制（新增，1.13 MB）', {
        taskId: photoTask.id,
        taskName: photoTask.name,
        path: '/家庭备份/照片库/2026-11/IMG_3801.JPG',
        time: nowMinus(2 * HOUR + 40_000)
      }),
      logEntry('info', '已复制（更新，795 KB）', {
        taskId: photoTask.id,
        taskName: photoTask.name,
        path: '/家庭备份/照片库/2026-10/IMG_3410.JPG',
        time: nowMinus(2 * HOUR + 20_000)
      }),
      logEntry('success', '同步结束：复制 6 个文件（复制 6，删除 0，失败 0）', {
        taskId: photoTask.id,
        taskName: photoTask.name,
        time: nowMinus(2 * HOUR)
      }),
      logEntry('info', '已复制（更新，428 KB）', {
        taskId: docsTask.id,
        taskName: docsTask.name,
        path: '/家庭备份/文档与设计稿/合同/2026-租房合同.pdf',
        time: nowMinus(26 * HOUR + 30_000)
      }),
      logEntry('warn', '本机已删除，进入 7 天观察期', {
        taskId: photoTask.id,
        taskName: photoTask.name,
        path: '/家庭备份/照片库/2020/旧手机导出/IMG_0088.JPG',
        time: nowMinus(2 * DAY)
      }),
      logEntry('warn', '复制失败，正在重试（读取 NAS 超时）', {
        taskId: workTask.id,
        taskName: workTask.name,
        path: '/家庭备份/工作资料/会议记录.md',
        time: nowMinus(3 * DAY + 30_000)
      }),
      logEntry('error', '复制失败：读取 NAS 超时', {
        taskId: workTask.id,
        taskName: workTask.name,
        path: '/家庭备份/工作资料/会议记录.md',
        time: nowMinus(3 * DAY + 20_000)
      }),
      logEntry('warn', '本机已删除，进入 7 天观察期', {
        taskId: photoTask.id,
        taskName: photoTask.name,
        path: '/家庭备份/照片库/2019/春节合影.JPG',
        time: nowMinus(8 * DAY)
      }),
      logEntry('info', '任务「文档与设计稿」已保存', { time: nowMinus(20 * DAY) })
    ]
  }

  seedData()
  seedTasks()

  function emit(event: BackendEvent): void {
    for (const listener of listeners) listener(event)
  }

  function buildPending(): PendingDeletion[] {
    const pending: PendingDeletion[] = []
    for (const task of tasks) {
      const state = states.get(task.id)
      if (!state) continue
      for (const item of state.pending) {
        pending.push({ ...item, taskId: task.id, taskName: task.name, graceDays: task.graceDays })
      }
    }
    return pending.sort((a, b) => a.deletedAt - b.deletedAt)
  }

  function currentState(): AppState {
    const pending = buildPending()
    const now = Date.now()
    const lastRunAt = runs.reduce((latest, run) => Math.max(latest, run.finishedAt), 0)
    const syncedBytes = runs
      .filter((run) => now - run.finishedAt <= 7 * DAY)
      .reduce((sum, run) => sum + run.copiedBytes, 0)
    return {
      connection,
      lastConnection,
      tasks: [...tasks].sort((a, b) => a.createdAt - b.createdAt),
      runs,
      pending,
      logs: logs.slice(-120),
      stats: {
        taskCount: tasks.length,
        lastRunAt: lastRunAt || undefined,
        pendingCount: pending.length,
        dueSoonCount: pending.filter(
          (item) => item.deletedAt + item.graceDays * DAY <= now + DAY
        ).length,
        syncedBytes
      },
      settings: { defaultGraceDays: 7, logRetentionDays: 30, logViewLimit: 400 },
      platform: 'browser',
      hasDemoData: true
    }
  }

  /** 整块磁盘作为源时，把其下已登记的子目录一起纳入预览。 */
  function sourceFilesFor(root: string): MockSourceFile[] {
    const direct = sourceTrees[root] ?? []
    const nested = Object.entries(sourceTrees).filter(([key]) => {
      if (key === root) return false
      const prefix = key.replace(/[\\/]+$/, '')
      return prefix.startsWith(`${root.replace(/[\\/]+$/, '')}\\`) || prefix.startsWith(`${root.replace(/[\\/]+$/, '')}/`)
    })
    const files = [...direct]
    for (const [key, children] of nested) {
      const relativeRoot = key
        .slice(root.replace(/[\\/]+$/, '').length)
        .replace(/^[\\/]+/, '')
        .replace(/\\/g, '/')
      for (const file of children) {
        files.push({
          ...file,
          rel: relativeRoot ? `${relativeRoot}/${file.rel}` : file.rel
        })
      }
    }
    return files
  }

  function listChildren(path: string): RemoteEntry[] {
    const normalized = path === '/' ? '/' : path.replace(/\/+$/, '')
    const prefix = normalized === '/' ? '/' : `${normalized}/`
    const children: RemoteEntry[] = []
    for (const node of remote) {
      if (node.path === normalized) continue
      if (!node.path.startsWith(prefix)) continue
      const rest = node.path.slice(prefix.length)
      if (!rest || rest.includes('/')) continue
      children.push({
        name: rest,
        path: node.path,
        type: node.type,
        size: node.size,
        mtimeMs: node.mtimeMs
      })
    }
    return children.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1
      return a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true })
    })
  }

  function buildPlan(task: SyncTask, runId: string): { plan: SyncPlan; state: TaskSyncState } {
    const source = states.get(task.id) ?? { index: {}, pending: [] }
    const state: TaskSyncState = {
      index: structuredClone(source.index),
      pending: structuredClone(source.pending),
      lastRun: source.lastRun
    }
    const notices: Array<{ level: LogLevel; message: string; path?: string }> = []
    const copies: SyncPlan['copies'] = []
    const deletes: DeleteAction[] = []
    const conflicts: SyncPlan['conflicts'] = []
    const localFiles = new Map<
      string,
      { sourcePath: string; remotePath: string; size: number; mtimeMs: number }
    >()
    const aliases = new Set<string>()
    let scannedFiles = 0

    for (const root of task.sources) {
      const alias = task.sourceAliases?.[root] ?? sourceAlias(root, [...aliases])
      aliases.add(alias)
      for (const file of sourceFilesFor(root)) {
        const key = `${alias}/${file.rel}`
        const remotePath = joinRemotePath(task.targetDir, alias, file.rel)
        localFiles.set(key, {
          sourcePath: `${root.replace(/[\\/]+$/, '')}\\${file.rel.replace(/\//g, '\\')}`,
          remotePath,
          size: file.size,
          mtimeMs: file.mtimeMs
        })
        scannedFiles += 1
      }
    }

    for (const pending of [...state.pending]) {
      if (localFiles.has(pending.key)) {
        state.pending = state.pending.filter((item) => item.key !== pending.key)
        notices.push({ level: 'info', message: '文件已恢复，取消观察期', path: pending.remotePath })
      }
    }

    for (const [key, file] of localFiles) {
      const known = state.index[key]
      if (!known) {
        copies.push({ key, sourcePath: file.sourcePath, remotePath: file.remotePath, size: file.size, kind: 'new' })
        continue
      }
      if (known.sourceSize === file.size && known.sourceMtimeMs === file.mtimeMs) continue
      const node = remote.find((item) => item.path === file.remotePath)
      if (!node) {
        copies.push({ key, sourcePath: file.sourcePath, remotePath: file.remotePath, size: file.size, kind: 'updated' })
        continue
      }
      const remoteChanged =
        node.size !== known.remoteSize || Math.abs(node.mtimeMs - known.remoteMtimeMs) > 2000
      if (remoteChanged) {
        conflicts.push({
          key,
          remotePath: file.remotePath,
          sourcePath: file.sourcePath,
          localSize: file.size,
          remoteSize: node.size,
          resolution: task.conflictPolicy === 'local-wins' ? 'overwritten' : 'skipped'
        })
        if (task.conflictPolicy === 'local-wins') {
          copies.push({
            key,
            sourcePath: file.sourcePath,
            remotePath: file.remotePath,
            size: file.size,
            kind: 'conflict-local-wins'
          })
        } else {
          notices.push({ level: 'warn', message: '两边都已修改，按设置跳过该文件', path: file.remotePath })
        }
        continue
      }
      copies.push({
        key,
        sourcePath: file.sourcePath,
        remotePath: file.remotePath,
        size: file.size,
        kind: 'updated'
      })
    }

    let keptRemoteCount = 0
    for (const [key, entry] of Object.entries(state.index)) {
      if (localFiles.has(key)) continue
      if (task.mode === 'sync-only') {
        delete state.index[key]
        state.pending = state.pending.filter((item) => item.key !== key)
        keptRemoteCount += 1
        continue
      }
      if (task.mode === 'delete-follow') {
        deletes.push({
          key,
          remotePath: entry.remotePath,
          sourcePath: entry.sourcePath,
          size: entry.sourceSize,
          reason: 'delete-follow'
        })
        continue
      }
      let pending = state.pending.find((item) => item.key === key)
      if (!pending) {
        pending = {
          key,
          remotePath: entry.remotePath,
          sourcePath: entry.sourcePath,
          size: entry.sourceSize,
          deletedAt: Date.now(),
          taskId: task.id,
          taskName: task.name,
          graceDays: task.graceDays
        }
        state.pending.push(pending)
        notices.push({
          level: 'info',
          message: `本机已删除，进入 ${task.graceDays} 天观察期`,
          path: entry.remotePath
        })
        continue
      }
      pending.graceDays = task.graceDays
      if (Date.now() >= pending.deletedAt + task.graceDays * DAY) {
        deletes.push({
          key,
          remotePath: entry.remotePath,
          sourcePath: entry.sourcePath,
          size: entry.sourceSize,
          reason: 'grace-expired'
        })
      }
    }

    if (keptRemoteCount > 0) {
      notices.push({
        level: 'info',
        message: `${keptRemoteCount} 个文件在本机已删除，按「仅同步」策略保留 NAS 上的副本`
      })
    }

    const copyBytes = copies.reduce((sum, item) => sum + item.size, 0)
    const deleteBytes = deletes.reduce((sum, item) => sum + item.size, 0)
    const plan: SyncPlan = {
      runId,
      taskId: task.id,
      taskName: task.name,
      mode: task.mode,
      targetDir: task.targetDir,
      createdAt: Date.now(),
      copies,
      deletes,
      conflicts,
      pending: state.pending.map((item) => ({ ...item })),
      scannedFiles,
      ignoredFiles: 0,
      totals: {
        copyCount: copies.length,
        copyBytes,
        deleteCount: deletes.length,
        deleteBytes,
        conflictCount: conflicts.length,
        keptRemoteCount
      },
      requiresConfirmation: deletes.length > 0
    }
    notices.forEach((notice) => {
      logs.push(logEntry(notice.level, notice.message, { taskId: task.id, taskName: task.name, path: notice.path }))
    })
    return { plan, state }
  }

  function pruneEmptyParents(remotePath: string, stopAt: string): void {
    let parent = remotePath.slice(0, remotePath.lastIndexOf('/')) || '/'
    while (parent.startsWith(stopAt) && parent !== stopAt && parent !== '/') {
      const hasChildren = remote.some(
        (node) => node.path.startsWith(`${parent}/`) && node.path !== parent
      )
      if (hasChildren) break
      const index = remote.findIndex((node) => node.path === parent)
      if (index < 0) break
      remote.splice(index, 1)
      parent = parent.slice(0, parent.lastIndexOf('/')) || '/'
    }
  }

  async function execute(
    plannedRun: PlannedMock,
    confirmDeletes: boolean
  ): Promise<void> {
    if (plannedRun.plan.deletes.length > 0 && !confirmDeletes) {
      throw new Error('该计划包含删除操作，需要明确确认后才能执行')
    }
    if (active) throw new Error('已有同步任务在运行')
    const { plan, task, state } = plannedRun
    active = { plan, task, state, cancelled: false }
    const control = active
    const startedAt = Date.now()
    const total = plan.copies.length + plan.deletes.length
    let done = 0
    let copied = 0
    let copiedBytes = 0
    let deleted = 0
    let deletedBytes = 0
    let failed = 0

    const progress = (phase: ProgressEvent['phase'], current?: string): void => {
      const elapsed = Math.max(1, Date.now() - startedAt) / 1000
      emit({
        type: 'run:progress',
        progress: {
          runId: plan.runId,
          phase,
          current,
          done,
          total,
          copied,
          copiedBytes,
          deleted,
          failed,
          bytesTotal: plan.totals.copyBytes,
          bytesDone: copiedBytes,
          speedBytesPerSec: copiedBytes / elapsed,
          startedAt
        }
      })
    }

    logs.push(
      logEntry(
        'info',
        `开始同步：扫描 ${plan.scannedFiles} 个文件，复制 ${plan.totals.copyCount} 个，删除 ${plan.totals.deleteCount} 个`,
        { taskId: task.id, taskName: task.name }
      )
    )
    progress('copying')

    for (const action of plan.copies) {
      if (control.cancelled) break
      progress('copying', action.remotePath)
      const ok = await sleep(260 + Math.min(900, action.size / 3000), () => control.cancelled)
      if (!ok) break
      const node = remote.find((item) => item.path === action.remotePath)
      const sourceFile = [...localFilesFor(task)].find((file) => file.remotePath === action.remotePath)
      if (node) {
        node.size = action.size
        node.mtimeMs = Date.now()
      } else {
        const parent = action.remotePath.slice(0, action.remotePath.lastIndexOf('/'))
        ensureRemoteDir(parent)
        remote.push({ path: action.remotePath, type: 'file', size: action.size, mtimeMs: Date.now() })
      }
      state.index[action.key] = {
        key: action.key,
        sourcePath: action.sourcePath,
        remotePath: action.remotePath,
        sourceSize: action.size,
        sourceMtimeMs: sourceFile?.mtimeMs ?? Date.now(),
        remoteSize: action.size,
        remoteMtimeMs: Date.now()
      }
      state.pending = state.pending.filter((item) => item.key !== action.key)
      copied += 1
      copiedBytes += action.size
      done += 1
      logs.push(
        logEntry('info', `已复制（${action.kind === 'new' ? '新增' : '更新'}，${formatBytes(action.size)}）`, {
          taskId: task.id,
          taskName: task.name,
          path: action.remotePath
        })
      )
      progress('copying')
      emit({ type: 'state', state: currentState() })
    }

    if (!control.cancelled) {
      for (const action of plan.deletes) {
        if (control.cancelled) break
        progress('deleting', action.remotePath)
        const ok = await sleep(480, () => control.cancelled)
        if (!ok) break
        const index = remote.findIndex((node) => node.path === action.remotePath)
        if (index >= 0) remote.splice(index, 1)
        pruneEmptyParents(action.remotePath, plan.targetDir)
        delete state.index[action.key]
        state.pending = state.pending.filter((item) => item.key !== action.key)
        deleted += 1
        deletedBytes += action.size
        done += 1
        logs.push(
          logEntry(
            'warn',
            action.reason === 'grace-expired' ? '已删除 NAS 文件（观察期已满）' : '已删除 NAS 文件（删除跟随）',
            { taskId: task.id, taskName: task.name, path: action.remotePath }
          )
        )
        progress('deleting')
      }
    }

    const finishedAt = Date.now()
    const status: RunSummary['status'] = control.cancelled
      ? 'cancelled'
      : failed > 0
        ? 'partial'
        : 'success'
    const messageParts: string[] = []
    if (copied > 0) messageParts.push(`复制 ${copied} 个文件`)
    if (deleted > 0) messageParts.push(`删除 ${deleted} 个文件`)
    if (plan.conflicts.length > 0) messageParts.push(`${plan.conflicts.length} 个冲突`)
    const summary: RunSummary = {
      id: plan.runId,
      taskId: task.id,
      taskName: task.name,
      startedAt,
      finishedAt,
      status,
      copied,
      copiedBytes,
      deleted,
      deletedBytes,
      failed,
      conflicts: plan.conflicts.length,
      scanned: plan.scannedFiles,
      message: control.cancelled
        ? '已手动停止'
        : messageParts.join(' · ') || '没有需要同步的变化'
    }
    states.set(task.id, state)
    task.lastRunAt = finishedAt
    runs = [summary, ...runs].slice(0, 80)
    logs.push(
      logEntry('success', `同步结束：${summary.message}（复制 ${copied}，删除 ${deleted}，失败 0）`, {
        taskId: task.id,
        taskName: task.name
      })
    )
    active = undefined
    emit({ type: 'run:done', summary })
    emit({ type: 'state', state: currentState() })
  }

  function localFilesFor(task: SyncTask): Array<{ remotePath: string; mtimeMs: number }> {
    const result: Array<{ remotePath: string; mtimeMs: number }> = []
    const aliases = new Set<string>()
    for (const root of task.sources) {
      const alias = task.sourceAliases?.[root] ?? sourceAlias(root, [...aliases])
      aliases.add(alias)
      for (const file of sourceFilesFor(root)) {
        result.push({
          remotePath: joinRemotePath(task.targetDir, alias, file.rel),
          mtimeMs: file.mtimeMs
        })
      }
    }
    return result
  }

  return {
    platform: 'browser',
    isMock: true,

    async connect(config: ConnectionConfig): Promise<ConnectResult> {
      await sleep(600)
      if (!config.demo) {
        if (!config.address.trim()) return { ok: false, error: '请填写 NAS 地址' }
        if (!config.username.trim()) return { ok: false, error: '请填写用户名' }
        if (!config.password) return { ok: false, error: '请填写密码' }
      }
      const info: NasInfo = {
        protocol: config.demo ? 'local' : config.protocol,
        address: config.demo ? '演示 NAS' : config.address,
        rootLabel: '/',
        totalBytes: 8 * 1024 ** 4,
        freeBytes: 3.2 * 1024 ** 4
      }
      connection = {
        protocol: info.protocol,
        address: info.address,
        username: config.demo ? '演示模式' : config.username,
        connectedAt: Date.now(),
        info
      }
      if (!config.demo) {
        lastConnection = {
          protocol: config.protocol,
          address: config.address,
          username: config.username
        }
      }
      logs.push(logEntry('success', config.demo ? '已连接演示 NAS' : `已连接 NAS（${config.protocol.toUpperCase()}）`))
      const state = currentState()
      emit({ type: 'state', state })
      return { ok: true, connection, state }
    },

    async disconnect(): Promise<AppState> {
      connection = null
      logs.push(logEntry('info', '已断开 NAS 连接'))
      const state = currentState()
      emit({ type: 'state', state })
      return state
    },

    async getState(): Promise<AppState> {
      return currentState()
    },

    async listDisks(): Promise<DiskInfo[]> {
      return disks
    },

    async pickFolder(): Promise<string | null> {
      return 'D:\\照片库\\2026-12'
    },

    async browseRemote(path: string): Promise<RemoteEntry[]> {
      if (!connection) throw new Error('尚未连接 NAS')
      await sleep(180)
      const normalized = path === '/' ? '/' : path.replace(/\/+$/, '')
      const node = remote.find((item) => item.path === normalized)
      if (!node || node.type !== 'dir') throw new Error('目录不存在')
      return listChildren(normalized)
    },

    async createRemoteFolder(path: string): Promise<RemoteEntry> {
      if (!connection) throw new Error('尚未连接 NAS')
      await sleep(240)
      const normalized = path.replace(/\/+$/, '')
      if (normalized === '/') throw new Error('请输入文件夹名称')
      if (remote.some((node) => node.path === normalized)) throw new Error('同名文件夹已存在')
      const parent = normalized.slice(0, normalized.lastIndexOf('/')) || '/'
      const parentNode = remote.find((item) => item.path === parent)
      if (!parentNode || parentNode.type !== 'dir') throw new Error('上级目录不存在')
      remote.push({ path: normalized, type: 'dir', size: 0, mtimeMs: Date.now() })
      const entry: RemoteEntry = {
        name: basename(normalized),
        path: normalized,
        type: 'dir',
        size: 0,
        mtimeMs: Date.now()
      }
      emit({ type: 'state', state: currentState() })
      return entry
    },

    async saveTask(input: TaskInput): Promise<AppState> {
      const name = input.name.trim()
      if (!name) throw new Error('请填写任务名称')
      if (input.sources.length === 0) throw new Error('请至少选择一个同步源')
      if (!input.targetDir) throw new Error('请选择 NAS 目标目录')
      const existing = input.id ? tasks.find((task) => task.id === input.id) : undefined
      const usedAliases: string[] = []
      const sourceAliases: Record<string, string> = {}
      for (const source of input.sources) {
        const base = existing?.sourceAliases?.[source] ?? sourceAlias(source, usedAliases)
        let candidate = base
        let index = 2
        while (usedAliases.includes(candidate)) {
          candidate = `${base} (${index})`
          index += 1
        }
        usedAliases.push(candidate)
        sourceAliases[source] = candidate
      }
      const task: SyncTask = {
        id: existing?.id ?? crypto.randomUUID(),
        name,
        sources: [...input.sources],
        sourceAliases,
        targetDir: input.targetDir,
        mode: input.mode,
        conflictPolicy: input.conflictPolicy,
        graceDays: input.graceDays,
        verifyHash: input.verifyHash,
        createdAt: existing?.createdAt ?? Date.now(),
        updatedAt: Date.now(),
        lastRunAt: existing?.lastRunAt
      }
      if (existing) {
        task.lastRunAt = existing.lastRunAt
        tasks = tasks.map((item) => (item.id === task.id ? task : item))
        const state = states.get(task.id) ?? { index: {}, pending: [] }
        if (existing.targetDir !== task.targetDir || existing.sources.join('|') !== task.sources.join('|')) {
          state.index = {}
          state.pending = []
        }
        states.set(task.id, state)
      } else {
        tasks.push(task)
        states.set(task.id, { index: {}, pending: [] })
      }
      logs.push(logEntry('info', `任务「${task.name}」已保存`))
      const state = currentState()
      emit({ type: 'state', state })
      return state
    },

    async deleteTask(taskId: string): Promise<AppState> {
      const task = tasks.find((item) => item.id === taskId)
      tasks = tasks.filter((item) => item.id !== taskId)
      states.delete(taskId)
      if (task) {
        logs.push(
          logEntry('warn', `任务「${task.name}」已删除，NAS 上的文件保持原样`, {
            taskId,
            taskName: task.name
          })
        )
      }
      const state = currentState()
      emit({ type: 'state', state })
      return state
    },

    async planRun(taskId: string): Promise<PlanResult> {
      const task = tasks.find((item) => item.id === taskId)
      if (!task) throw new Error('任务不存在')
      if (!connection) throw new Error('尚未连接 NAS')
      if (active) throw new Error('已有同步任务在运行，请等待完成')
      await sleep(420)
      const runId = crypto.randomUUID()
      const { plan, state } = buildPlan(task, runId)
      states.set(task.id, state)
      planned.set(runId, { plan, task, state })
      const stateSnapshot = currentState()
      emit({ type: 'state', state: stateSnapshot })
      return {
        plan,
        hasChanges: plan.copies.length + plan.deletes.length > 0 || plan.conflicts.length > 0
      }
    },

    async executeRun(input: ExecuteRunInput): Promise<void> {
      const plannedRun = planned.get(input.runId)
      if (!plannedRun) throw new Error('同步计划已失效，请重新运行')
      planned.delete(input.runId)
      void execute(plannedRun, input.confirmDeletes).catch((error) => {
        active = undefined
        emit({ type: 'run:error', runId: input.runId, message: (error as Error).message })
      })
    },

    async cancelRun(runId: string): Promise<void> {
      if (active && active.plan.runId === runId) {
        active.cancelled = true
      }
    },

    async getLogs(filter: LogFilter = {}): Promise<LogEntry[]> {
      await sleep(120)
      let entries = [...logs]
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
      return entries.slice(-(filter.limit ?? 400))
    },

    async openLogFolder(): Promise<void> {
      // 浏览器预览没有本地目录
    },

    onEvent(listener: (event: BackendEvent) => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
}
