import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { IndexEntry, PendingDeletion, RunSummary, TaskSyncState } from '../shared/types'
import { LocalAdapter } from './nas/localAdapter'
import { joinRemote } from './nas/paths'
import type { AppStore } from './store'

const DAY = 24 * 60 * 60 * 1000

async function writeFixture(filePath: string, size: number, ageDays: number): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  const seed = Buffer.from(`ancang-demo:${path.basename(filePath)};`)
  const buffer = Buffer.alloc(size)
  for (let offset = 0; offset < size; offset += seed.length) {
    seed.copy(buffer, offset)
  }
  await fs.writeFile(filePath, buffer)
  const time = new Date(Date.now() - ageDays * DAY)
  await fs.utimes(filePath, time, time)
}

function runId(): string {
  return randomUUID()
}

/**
 * 首次进入演示模式时准备一套可真实同步的数据：
 * 本机示例目录 + 演示 NAS 目录 + 两个示例任务 + 观察期中的删除记录。
 */
export async function ensureDemoData(store: AppStore, demoRoot: string): Promise<void> {
  if (store.demoSeeded) return
  if (store.tasks.length > 0) {
    store.setDemoSeeded()
    return
  }

  const sourcesRoot = path.join(store.userDataDir, 'demo-sources')
  const photosRoot = path.join(sourcesRoot, '照片库')
  const docsRoot = path.join(sourcesRoot, '文档与设计稿')

  const remoteSeed: Array<[string, number, number]> = [
    ['/家庭备份/照片库/2026-09/IMG_3121.JPG', 860_000, 42],
    ['/家庭备份/照片库/2026-09/IMG_3122.JPG', 910_000, 41],
    ['/家庭备份/照片库/2026-10/IMG_3410.JPG', 780_000, 20],
    ['/家庭备份/照片库/2019/春节合影.JPG', 1_240_000, 380],
    ['/家庭备份/照片库/2020/旧手机导出/IMG_0088.JPG', 640_000, 300],
    ['/家庭备份/照片库/精选/封面.JPG', 1_560_000, 60],
    ['/家庭备份/文档与设计稿/合同/2026-租房合同.pdf', 420_000, 35],
    ['/家庭备份/文档与设计稿/笔记/读书笔记.md', 18_000, 12]
  ]
  for (const [remotePath, size, age] of remoteSeed) {
    await writeFixture(path.join(demoRoot, remotePath), size, age)
  }

  const localSeed: Array<[string, number, number]> = [
    ['/2026-09/IMG_3121.JPG', 860_000, 42],
    ['/2026-09/IMG_3122.JPG', 910_000, 41],
    ['/2026-10/IMG_3410.JPG', 795_000, 1],
    ['/2026-11/IMG_3801.JPG', 1_130_000, 3],
    ['/2026-11/IMG_3802.JPG', 980_000, 3],
    ['/2026-12/雪后阳台.mp4', 2_460_000, 2]
  ]
  for (const [rel, size, age] of localSeed) {
    await writeFixture(path.join(photosRoot, rel), size, age)
  }

  const docSeed: Array<[string, number, number]> = [
    ['/合同/2026-租房合同.pdf', 420_000, 35],
    ['/笔记/读书笔记.md', 18_000, 12],
    ['/笔记/家用 NAS 选购.md', 9_400, 4],
    ['/设计/安仓图标.afdesign', 2_200_000, 2]
  ]
  for (const [rel, size, age] of docSeed) {
    await writeFixture(path.join(docsRoot, rel), size, age)
  }

  const photosTask = await store.upsertTask({
    name: '照片库',
    sources: [photosRoot],
    targetDir: '/家庭备份',
    mode: 'grace-delete',
    conflictPolicy: 'local-wins',
    graceDays: 7,
    verifyHash: false
  })
  const docsTask = await store.upsertTask({
    name: '文档与设计稿',
    sources: [docsRoot],
    targetDir: '/家庭备份',
    mode: 'sync-only',
    conflictPolicy: 'skip',
    graceDays: 7,
    verifyHash: false
  })

  const adapter = new LocalAdapter(demoRoot, '演示 NAS')
  const index: Record<string, IndexEntry> = {}
  const synced: Array<{ remote: string; local: string }> = [
    { remote: '/家庭备份/照片库/2026-09/IMG_3121.JPG', local: path.join(photosRoot, '2026-09/IMG_3121.JPG') },
    { remote: '/家庭备份/照片库/2026-09/IMG_3122.JPG', local: path.join(photosRoot, '2026-09/IMG_3122.JPG') },
    { remote: '/家庭备份/照片库/2026-10/IMG_3410.JPG', local: path.join(photosRoot, '2026-10/IMG_3410.JPG') }
  ]
  for (const item of synced) {
    const localStat = await fs.stat(item.local)
    const remoteStat = await adapter.stat(item.remote)
    if (!remoteStat) continue
    const key = `照片库/${path.relative(photosRoot, item.local).split(path.sep).join('/')}`
    index[key] = {
      key,
      sourcePath: item.local,
      remotePath: item.remote,
      sourceSize: localStat.size,
      sourceMtimeMs: localStat.mtimeMs,
      remoteSize: remoteStat.size,
      remoteMtimeMs: remoteStat.mtimeMs
    }
  }
  // 让一张照片呈现「本机修改过、尚未同步」的状态
  const editedKey = '照片库/2026-10/IMG_3410.JPG'
  if (index[editedKey]) {
    index[editedKey].sourceSize = 780_000
    index[editedKey].sourceMtimeMs = Date.now() - 20 * DAY
  }

  const pendingDeleted: PendingDeletion[] = []
  const deletedSeeds: Array<{ rel: string; remote: string; size: number; days: number }> = [
    { rel: '2019/春节合影.JPG', remote: '/家庭备份/照片库/2019/春节合影.JPG', size: 1_240_000, days: 8 },
    {
      rel: '2020/旧手机导出/IMG_0088.JPG',
      remote: '/家庭备份/照片库/2020/旧手机导出/IMG_0088.JPG',
      size: 640_000,
      days: 2
    }
  ]
  for (const item of deletedSeeds) {
    const remoteStat = await adapter.stat(item.remote)
    if (!remoteStat) continue
    const key = `照片库/${item.rel}`
    index[key] = {
      key,
      sourcePath: path.join(photosRoot, item.rel),
      remotePath: item.remote,
      sourceSize: item.size,
      sourceMtimeMs: Date.now() - (item.days + 30) * DAY,
      remoteSize: remoteStat.size,
      remoteMtimeMs: remoteStat.mtimeMs
    }
    pendingDeleted.push({
      key,
      remotePath: item.remote,
      sourcePath: path.join(photosRoot, item.rel),
      size: item.size,
      deletedAt: Date.now() - item.days * DAY,
      taskId: photosTask.id,
      taskName: photosTask.name,
      graceDays: photosTask.graceDays
    })
  }

  const docsIndex: Record<string, IndexEntry> = {}
  for (const rel of ['合同/2026-租房合同.pdf', '笔记/读书笔记.md']) {
    const localPath = path.join(docsRoot, rel)
    const remotePath = joinRemote('/家庭备份/文档与设计稿', rel)
    const localStat = await fs.stat(localPath)
    const remoteStat = await adapter.stat(remotePath)
    if (!remoteStat) continue
    const key = `文档与设计稿/${rel}`
    docsIndex[key] = {
      key,
      sourcePath: localPath,
      remotePath,
      sourceSize: localStat.size,
      sourceMtimeMs: localStat.mtimeMs,
      remoteSize: remoteStat.size,
      remoteMtimeMs: remoteStat.mtimeMs
    }
  }
  // 一个仅存在于 NAS、已从本机删除的文件，用于演示「仅同步」不删除远端
  const keptRemote = '/家庭备份/文档与设计稿/归档/2024-总结.pdf'
  await writeFixture(path.join(demoRoot, keptRemote), 310_000, 200)
  const keptStat = await adapter.stat(keptRemote)
  if (keptStat) {
    docsIndex['文档与设计稿/归档/2024-总结.pdf'] = {
      key: '文档与设计稿/归档/2024-总结.pdf',
      sourcePath: path.join(docsRoot, '归档/2024-总结.pdf'),
      remotePath: keptRemote,
      sourceSize: 310_000,
      sourceMtimeMs: Date.now() - 200 * DAY,
      remoteSize: keptStat.size,
      remoteMtimeMs: keptStat.mtimeMs
    }
  }

  const photosState: TaskSyncState = {
    index,
    pending: pendingDeleted,
    lastRun: undefined
  }
  const docsState: TaskSyncState = { index: docsIndex, pending: [] }
  store.setTaskState(photosTask.id, photosState)
  store.setTaskState(docsTask.id, docsState)

  const now = Date.now()
  const runs: RunSummary[] = [
    {
      id: runId(),
      taskId: photosTask.id,
      taskName: photosTask.name,
      startedAt: now - 2 * 3600_000,
      finishedAt: now - 2 * 3600_000 + 96_000,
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
      id: runId(),
      taskId: docsTask.id,
      taskName: docsTask.name,
      startedAt: now - 26 * 3600_000,
      finishedAt: now - 26 * 3600_000 + 42_000,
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
      id: runId(),
      taskId: photosTask.id,
      taskName: photosTask.name,
      startedAt: now - 7 * DAY,
      finishedAt: now - 7 * DAY + 68_000,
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
      id: runId(),
      taskId: docsTask.id,
      taskName: docsTask.name,
      startedAt: now - 5 * DAY,
      finishedAt: now - 5 * DAY + 28_000,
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
      id: runId(),
      taskId: photosTask.id,
      taskName: photosTask.name,
      startedAt: now - 9 * DAY,
      finishedAt: now - 9 * DAY + 74_000,
      status: 'success',
      copied: 5,
      copiedBytes: 4_180_000,
      deleted: 0,
      deletedBytes: 0,
      failed: 0,
      conflicts: 0,
      scanned: 12,
      message: '复制 5 个文件'
    },
    {
      id: runId(),
      taskId: photosTask.id,
      taskName: photosTask.name,
      startedAt: now - 12 * DAY,
      finishedAt: now - 12 * DAY + 51_000,
      status: 'success',
      copied: 2,
      copiedBytes: 1_760_000,
      deleted: 0,
      deletedBytes: 0,
      failed: 0,
      conflicts: 0,
      scanned: 9,
      message: '复制 2 个文件'
    }
  ]
  for (const summary of runs) store.addRun(summary)

  store.appendLog({
    level: 'info',
    taskId: photosTask.id,
    taskName: photosTask.name,
    message: '演示数据已准备完成，可以运行一次同步查看完整流程',
    time: now - 60_000
  })
  store.appendLog({
    level: 'info',
    taskId: docsTask.id,
    taskName: docsTask.name,
    message: '已复制（更新，428 KB）',
    path: '/家庭备份/文档与设计稿/合同/2026-租房合同.pdf',
    time: now - 26 * 3600_000 + 30_000
  })
  store.setDemoSeeded()
  await store.save()
}
