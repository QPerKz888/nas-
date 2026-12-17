import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import type {
  CopyAction,
  LogLevel,
  ProgressEvent,
  RunSummary,
  SyncPlan,
  SyncTask,
  TaskSyncState
} from '../../shared/types'
import { isInsidePath, parentRemote } from '../nas/paths'
import type { NasAdapter } from '../nas/types'

const MAX_HASH_BYTES = 256 * 1024 * 1024
const MAX_ATTEMPTS = 2

export interface RunControl {
  cancelled: boolean
}

export interface ExecuteOptions {
  plan: SyncPlan
  task: SyncTask
  state: TaskSyncState
  adapter: NasAdapter
  control: RunControl
  log: (level: LogLevel, message: string, path?: string) => void
  onProgress: (progress: ProgressEvent) => void
  onIndexDirty?: () => void
}

function hashFile(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

function hashBuffer(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex')
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function verifyCopy(
  file: CopyAction,
  task: SyncTask,
  adapter: NasAdapter,
  log: ExecuteOptions['log']
): Promise<void> {
  const remote = await adapter.stat(file.remotePath)
  if (!remote) throw new Error('上传后未在 NAS 上找到文件')
  if (remote.size !== file.size) {
    throw new Error(`大小校验不一致（本机 ${file.size} 字节，NAS ${remote.size} 字节）`)
  }
  if (!task.verifyHash) return
  if (file.size > MAX_HASH_BYTES) {
    log('warn', '文件超过 256 MB，跳过内容校验', file.remotePath)
    return
  }
  const [localHash, remoteBuffer] = await Promise.all([
    hashFile(file.sourcePath),
    adapter.readFile(file.remotePath, MAX_HASH_BYTES)
  ])
  if (localHash !== hashBuffer(remoteBuffer)) {
    throw new Error('SHA-256 校验不一致')
  }
}

export async function executePlan(options: ExecuteOptions): Promise<RunSummary> {
  const { plan, task, state, adapter, control, log, onProgress } = options
  const startedAt = Date.now()
  const totalActions = plan.copies.length + plan.deletes.length
  let done = 0
  let copied = 0
  let copiedBytes = 0
  let deleted = 0
  let deletedBytes = 0
  let failed = 0
  const preexistingDirs = new Set<string>()
  let lastEmit = 0

  const emit = (phase: ProgressEvent['phase'], current?: string): void => {
    const now = Date.now()
    if (phase !== 'done' && now - lastEmit < 80 && !current) return
    lastEmit = now
    const elapsed = Math.max(1, now - startedAt) / 1000
    onProgress({
      runId: plan.runId,
      phase,
      current,
      done,
      total: totalActions,
      copied,
      copiedBytes,
      deleted,
      failed,
      bytesTotal: plan.totals.copyBytes,
      bytesDone: copiedBytes,
      speedBytesPerSec: copiedBytes / elapsed,
      startedAt
    })
  }

  emit('copying')

  for (const file of plan.copies) {
    if (control.cancelled) break
    emit('copying', file.remotePath)
    let success = false
    let remoteEntry: Awaited<ReturnType<NasAdapter['stat']>> = null
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        const parent = parentRemote(file.remotePath)
        if (!preexistingDirs.has(parent)) {
          await adapter.mkdir(parent)
          preexistingDirs.add(parent)
        }
        await adapter.upload(file.sourcePath, file.remotePath)
        await verifyCopy(file, task, adapter, log)
        remoteEntry = await adapter.stat(file.remotePath)
        success = true
        break
      } catch (error) {
        const message = (error as Error).message || '未知错误'
        if (attempt < MAX_ATTEMPTS && !control.cancelled) {
          log('warn', `复制失败，正在重试（${message}）`, file.remotePath)
          await delay(700)
          continue
        }
        log('error', `复制失败：${message}`, file.remotePath)
      }
    }

    if (success && remoteEntry) {
      state.index[file.key] = {
        key: file.key,
        sourcePath: file.sourcePath,
        remotePath: file.remotePath,
        sourceSize: file.size,
        sourceMtimeMs: await statMtime(file.sourcePath),
        remoteSize: remoteEntry.size,
        remoteMtimeMs: remoteEntry.mtimeMs
      }
      state.pending = state.pending.filter((item) => item.key !== file.key)
      copied += 1
      copiedBytes += file.size
      const kindLabel =
        file.kind === 'new' ? '新增' : file.kind === 'conflict-local-wins' ? '冲突覆盖' : '更新'
      log('info', `已复制（${kindLabel}，${formatBytes(file.size)}）`, file.remotePath)
    } else {
      delete state.index[file.key]
      failed += 1
    }
    done += 1
    options.onIndexDirty?.()
    emit('copying')
  }

  if (!control.cancelled && plan.deletes.length > 0) {
    emit('deleting')
    for (const action of plan.deletes) {
      if (control.cancelled) break
      emit('deleting', action.remotePath)
      try {
        await adapter.deleteFile(action.remotePath)
        delete state.index[action.key]
        state.pending = state.pending.filter((item) => item.key !== action.key)
        deleted += 1
        deletedBytes += action.size
        log(
          'warn',
          action.reason === 'grace-expired'
            ? '已删除 NAS 文件（观察期已满）'
            : '已删除 NAS 文件（删除跟随）',
          action.remotePath
        )
      } catch (error) {
        failed += 1
        log('error', `删除失败：${(error as Error).message}`, action.remotePath)
      }
      done += 1
      options.onIndexDirty?.()
      emit('deleting')
    }
    if (deleted > 0) await pruneEmptyDirs(plan, adapter)
  }

  const finishedAt = Date.now()
  let status: RunSummary['status'] = 'success'
  if (control.cancelled) status = 'cancelled'
  else if (failed > 0) status = copied + deleted > 0 ? 'partial' : 'failed'

  const summary: RunSummary = {
    id: plan.runId,
    taskId: plan.taskId,
    taskName: plan.taskName,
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
    message:
      status === 'cancelled'
        ? '已手动停止'
        : failed > 0
          ? `${failed} 个操作失败，请查看日志`
          : buildSuccessMessage(copied, deleted, plan.conflicts.length)
  }

  state.lastRun = summary
  emit('done')
  return summary
}

async function statMtime(sourcePath: string): Promise<number> {
  try {
    const stat = await fs.stat(sourcePath)
    return stat.mtimeMs
  } catch {
    return Date.now()
  }
}

async function pruneEmptyDirs(plan: SyncPlan, adapter: NasAdapter): Promise<void> {
  const dirs = new Set<string>()
  for (const action of plan.deletes) {
    let parent = parentRemote(action.remotePath)
    while (isInsidePath(parent, plan.targetDir) && parent !== plan.targetDir) {
      dirs.add(parent)
      parent = parentRemote(parent)
    }
  }
  const sorted = [...dirs].sort((a, b) => b.split('/').length - a.split('/').length)
  for (const dir of sorted) {
    try {
      const entries = await adapter.listDir(dir)
      if (entries.length === 0) await adapter.rmdir(dir)
    } catch {
      // 清理空目录失败不影响同步结果
    }
  }
}

function buildSuccessMessage(copied: number, deleted: number, conflicts: number): string {
  const parts: string[] = []
  if (copied > 0) parts.push(`复制 ${copied} 个文件`)
  if (deleted > 0) parts.push(`删除 ${deleted} 个文件`)
  if (conflicts > 0) parts.push(`${conflicts} 个冲突`)
  if (parts.length === 0) return '没有需要同步的变化'
  return parts.join(' · ')
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[index]}`
}
