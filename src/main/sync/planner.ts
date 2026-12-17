import fs from 'node:fs/promises'
import path from 'node:path'
import type {
  CopyAction,
  ConflictItem,
  DeleteAction,
  LogLevel,
  PendingDeletion,
  SyncPlan,
  SyncTask,
  TaskSyncState
} from '../../shared/types'
import type { NasAdapter } from '../nas/types'
import {
  joinRemote,
  sourceAlias,
  toPosixRelative
} from '../nas/paths'

const IGNORED_NAMES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini'])
const DAY_MS = 24 * 60 * 60 * 1000
/** WebDAV 的时间精度为秒，比较时留出容差。 */
const REMOTE_MTIME_TOLERANCE = 2000

export interface PlanNotice {
  level: LogLevel
  message: string
  path?: string
}

export interface PlanOutcome {
  plan: SyncPlan
  state: TaskSyncState
  notices: PlanNotice[]
}

interface LocalFile {
  key: string
  sourcePath: string
  remotePath: string
  size: number
  mtimeMs: number
}

export interface BuildPlanOptions {
  task: SyncTask
  state: TaskSyncState
  adapter: NasAdapter
  runId: string
  now?: number
}

function shouldIgnore(name: string): boolean {
  return IGNORED_NAMES.has(name) || name.startsWith('~$') || name.endsWith('.ancang-part')
}

async function walkSource(
  root: string,
  alias: string,
  targetDir: string,
  onFile: (file: LocalFile) => void,
  onIgnored: () => void
): Promise<void> {
  const queue: Array<{ dir: string; rel: string }> = [{ dir: root, rel: '' }]
  while (queue.length > 0) {
    const current = queue.shift()
    if (!current) break
    let dirents
    try {
      dirents = await fs.readdir(current.dir, { withFileTypes: true })
    } catch {
      onIgnored()
      continue
    }
    for (const dirent of dirents) {
      if (shouldIgnore(dirent.name)) {
        onIgnored()
        continue
      }
      if (dirent.isSymbolicLink()) {
        onIgnored()
        continue
      }
      const fullPath = path.join(current.dir, dirent.name)
      const relPosix = toPosixRelative(current.rel ? `${current.rel}/${dirent.name}` : dirent.name)
      if (dirent.isDirectory()) {
        queue.push({ dir: fullPath, rel: relPosix })
        continue
      }
      if (!dirent.isFile()) {
        onIgnored()
        continue
      }
      try {
        const stat = await fs.stat(fullPath)
        onFile({
          key: `${alias}/${relPosix}`,
          sourcePath: fullPath,
          remotePath: joinRemote(targetDir, alias, relPosix),
          size: stat.size,
          mtimeMs: stat.mtimeMs
        })
      } catch {
        onIgnored()
      }
    }
  }
}

function belongsToTask(sourcePath: string, task: SyncTask): boolean {
  const source = sourcePath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  return task.sources.some((root) => {
    const base = root.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
    return source === base || source.startsWith(`${base}/`)
  })
}

function sameRemote(remoteSize: number, remoteMtimeMs: number, entry: { remoteSize: number; remoteMtimeMs: number }): boolean {
  if (remoteSize !== entry.remoteSize) return false
  return Math.abs(remoteMtimeMs - entry.remoteMtimeMs) <= REMOTE_MTIME_TOLERANCE
}

/**
 * 扫描全部同步源，结合上次同步的索引与观察列表，生成一次可审阅的计划。
 * 该函数不直接改动传入的 state，返回的 state 是应用计划后的副本。
 */
export async function buildPlan(options: BuildPlanOptions): Promise<PlanOutcome> {
  const { task, adapter, runId } = options
  const now = options.now ?? Date.now()
  const state: TaskSyncState = {
    index: structuredClone(options.state.index ?? {}),
    pending: structuredClone(options.state.pending ?? []),
    lastRun: options.state.lastRun
  }
  const notices: PlanNotice[] = []
  const copies: CopyAction[] = []
  const deletes: DeleteAction[] = []
  const conflicts: ConflictItem[] = []
  const localFiles = new Map<string, LocalFile>()
  let ignoredFiles = 0

  const usedAliases = new Set<string>(
    task.sources
      .map((source) => task.sourceAliases?.[source])
      .filter((alias): alias is string => Boolean(alias))
  )
  for (const source of task.sources) {
    const alias = task.sourceAliases?.[source] ?? sourceAlias(source, usedAliases)
    usedAliases.add(alias)
    await walkSource(
      source,
      alias,
      task.targetDir,
      (file) => {
        localFiles.set(file.key, file)
      },
      () => {
        ignoredFiles += 1
      }
    )
  }

  // 已恢复的文件：取消对应的待删除记录
  for (const pending of [...state.pending]) {
    if (localFiles.has(pending.key)) {
      state.pending = state.pending.filter((item) => item.key !== pending.key)
      notices.push({
        level: 'info',
        message: '文件已恢复，取消观察期',
        path: pending.remotePath
      })
    }
  }

  for (const file of localFiles.values()) {
    const known = state.index[file.key]
    if (!known) {
      copies.push({
        key: file.key,
        sourcePath: file.sourcePath,
        remotePath: file.remotePath,
        size: file.size,
        kind: 'new'
      })
      continue
    }
    if (known.sourceSize === file.size && known.sourceMtimeMs === file.mtimeMs) {
      continue
    }

    const remote = await adapter.stat(file.remotePath)
    if (!remote) {
      copies.push({
        key: file.key,
        sourcePath: file.sourcePath,
        remotePath: file.remotePath,
        size: file.size,
        kind: 'updated'
      })
      continue
    }
    const remoteChanged = !sameRemote(remote.size, remote.mtimeMs, known)
    if (remoteChanged) {
      const resolution = task.conflictPolicy === 'local-wins' ? 'overwritten' : 'skipped'
      conflicts.push({
        key: file.key,
        remotePath: file.remotePath,
        sourcePath: file.sourcePath,
        localSize: file.size,
        remoteSize: remote.size,
        resolution
      })
      if (resolution === 'overwritten') {
        copies.push({
          key: file.key,
          sourcePath: file.sourcePath,
          remotePath: file.remotePath,
          size: file.size,
          kind: 'conflict-local-wins'
        })
      } else {
        notices.push({
          level: 'warn',
          message: '两边都已修改，按设置跳过该文件',
          path: file.remotePath
        })
      }
      continue
    }
    copies.push({
      key: file.key,
      sourcePath: file.sourcePath,
      remotePath: file.remotePath,
      size: file.size,
      kind: 'updated'
    })
  }

  // 本机已删除：按策略决定保留、立即删除或进入观察期
  let keptRemoteCount = 0
  const deleteKeys = new Set<string>()
  for (const [key, entry] of Object.entries(state.index)) {
    if (localFiles.has(key)) continue
    if (!belongsToTask(entry.sourcePath, task)) {
      delete state.index[key]
      state.pending = state.pending.filter((item) => item.key !== key)
      continue
    }

    if (task.mode === 'sync-only') {
      delete state.index[key]
      state.pending = state.pending.filter((item) => item.key !== key)
      keptRemoteCount += 1
      continue
    }

    if (task.mode === 'delete-follow') {
      if (!deleteKeys.has(key)) {
        deleteKeys.add(key)
        deletes.push({
          key,
          remotePath: entry.remotePath,
          sourcePath: entry.sourcePath,
          size: entry.sourceSize,
          reason: 'delete-follow'
        })
      }
      continue
    }

    // grace-delete
    let pending = state.pending.find((item) => item.key === key)
    if (!pending) {
      pending = {
        key,
        remotePath: entry.remotePath,
        sourcePath: entry.sourcePath,
        size: entry.sourceSize,
        deletedAt: now,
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
    pending.taskName = task.name
    pending.size = entry.sourceSize
    const expiresAt = pending.deletedAt + task.graceDays * DAY_MS
    if (now >= expiresAt) {
      const remote = await adapter.stat(entry.remotePath)
      if (!remote) {
        delete state.index[key]
        state.pending = state.pending.filter((item) => item.key !== key)
        notices.push({
          level: 'info',
          message: 'NAS 上已不存在该文件，清除同步记录',
          path: entry.remotePath
        })
        continue
      }
      if (!deleteKeys.has(key)) {
        deleteKeys.add(key)
        deletes.push({
          key,
          remotePath: entry.remotePath,
          sourcePath: entry.sourcePath,
          size: entry.sourceSize,
          reason: 'grace-expired'
        })
      }
    }
  }

  if (keptRemoteCount > 0) {
    notices.push({
      level: 'info',
      message: `${keptRemoteCount} 个文件在本机已删除，按「仅同步」策略保留 NAS 上的副本`
    })
  }
  if (ignoredFiles > 0) {
    notices.push({
      level: 'info',
      message: `${ignoredFiles} 个项目被跳过（临时文件、符号链接或无法读取）`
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
    createdAt: now,
    copies,
    deletes,
    conflicts,
    pending: state.pending.map((item) => ({ ...item })),
    scannedFiles: localFiles.size,
    ignoredFiles,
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

  return { plan, state, notices }
}

export function pendingDaysLeft(pending: PendingDeletion, now = Date.now()): number {
  const expiresAt = pending.deletedAt + pending.graceDays * DAY_MS
  return Math.max(0, Math.ceil((expiresAt - now) / DAY_MS))
}
