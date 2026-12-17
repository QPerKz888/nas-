/**
 * 同步引擎自测：在临时目录中模拟 NAS，验证三种删除策略、冲突处理和校验。
 * 运行：npm run selftest
 */
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { SyncMode, SyncTask, TaskSyncState } from '../src/shared/types'
import { LocalAdapter } from '../src/main/nas/localAdapter'
import { buildPlan } from '../src/main/sync/planner'
import { executePlan } from '../src/main/sync/executor'
import { AppStore } from '../src/main/store'
import { ensureDemoData } from '../src/main/demo'

const ROOT = path.join(os.tmpdir(), `ancang-selftest-${process.pid}`)
const DAY = 24 * 60 * 60 * 1000
const results: string[] = []

async function write(file: string, content: string, ageHours = 0): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, content, 'utf8')
  if (ageHours > 0) {
    const time = new Date(Date.now() - ageHours * 3600_000)
    await fs.utimes(file, time, time)
  }
}

function makeTask(sources: string[], mode: SyncMode, overrides: Partial<SyncTask> = {}): SyncTask {
  return {
    id: `task-${Math.random().toString(36).slice(2, 8)}`,
    name: '自测任务',
    sources,
    targetDir: '/备份',
    mode,
    conflictPolicy: 'local-wins',
    graceDays: 7,
    verifyHash: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides
  }
}

async function planAndRun(
  task: SyncTask,
  state: TaskSyncState,
  nas: LocalAdapter,
  options: { confirm?: boolean; now?: number; verifyHash?: boolean } = {}
): Promise<{ plan: Awaited<ReturnType<typeof buildPlan>>['plan']; state: TaskSyncState; summary: Awaited<ReturnType<typeof executePlan>> }> {
  const runId = `run-${Math.random().toString(36).slice(2, 8)}`
  const outcome = await buildPlan({
    task: { ...task, verifyHash: options.verifyHash ?? task.verifyHash },
    state,
    adapter: nas,
    runId,
    now: options.now
  })
  if (outcome.plan.requiresConfirmation && !options.confirm) {
    return { plan: outcome.plan, state: outcome.state, summary: undefined as never }
  }
  const summary = await executePlan({
    plan: outcome.plan,
    task: { ...task, verifyHash: options.verifyHash ?? task.verifyHash },
    state: outcome.state,
    adapter: nas,
    control: { cancelled: false },
    log: () => undefined,
    onProgress: () => undefined
  })
  return { plan: outcome.plan, state: outcome.state, summary }
}

async function remoteExists(nasRoot: string, remotePath: string): Promise<boolean> {
  try {
    await fs.stat(path.join(nasRoot, remotePath))
    return true
  } catch {
    return false
  }
}

async function scenario(name: string): Promise<{ src: string; nasRoot: string; nas: LocalAdapter }> {
  const base = path.join(ROOT, name)
  const src = path.join(base, '本机照片')
  const nasRoot = path.join(base, 'nas')
  await fs.mkdir(src, { recursive: true })
  await fs.mkdir(nasRoot, { recursive: true })
  return { src, nasRoot, nas: new LocalAdapter(nasRoot) }
}

async function testInitialAndSyncOnly(): Promise<void> {
  const { src, nasRoot, nas } = await scenario('sync-only')
  await write(path.join(src, 'a.txt'), 'A1', 10)
  await write(path.join(src, '子目录/b.txt'), 'B1', 9)
  const task = makeTask([src], 'sync-only')
  let state: TaskSyncState = { index: {}, pending: [] }

  const first = await planAndRun(task, state, nas)
  assert.equal(first.plan.copies.length, 2)
  assert.equal(first.summary.copied, 2)
  assert.ok(await remoteExists(nasRoot, '/备份/本机照片/a.txt'))
  state = first.state

  await fs.rm(path.join(src, 'a.txt'))
  await write(path.join(src, '子目录/b.txt'), 'B2-longer', 1)
  const second = await planAndRun(task, state, nas)
  assert.equal(second.plan.copies.length, 1, '修改的文件应重新复制')
  assert.equal(second.plan.deletes.length, 0, '仅同步不能删除 NAS 文件')
  assert.equal(second.plan.totals.keptRemoteCount, 1)
  assert.equal(second.summary.deleted, 0)
  assert.ok(await remoteExists(nasRoot, '/备份/本机照片/a.txt'), 'NAS 上的旧文件应保留')
  results.push('仅同步：新增/修改会复制，本机删除不删除 NAS')
}

async function testDeleteFollow(): Promise<void> {
  const { src, nasRoot, nas } = await scenario('delete-follow')
  await write(path.join(src, 'keep.txt'), 'K', 5)
  await write(path.join(src, 'remove.txt'), 'R', 5)
  const task = makeTask([src], 'delete-follow')
  let state: TaskSyncState = { index: {}, pending: [] }
  const first = await planAndRun(task, state, nas)
  state = first.state

  await fs.rm(path.join(src, 'remove.txt'))
  const planResult = await planAndRun(task, state, nas, { confirm: false })
  assert.equal(planResult.plan.deletes.length, 1)
  assert.equal(planResult.plan.requiresConfirmation, true)
  assert.equal(planResult.plan.deletes[0].reason, 'delete-follow')
  assert.ok(await remoteExists(nasRoot, '/备份/本机照片/remove.txt'), '未确认时不得删除')

  const confirmed = await planAndRun(task, state, nas, { confirm: true })
  assert.equal(confirmed.summary.deleted, 1)
  assert.equal(await remoteExists(nasRoot, '/备份/本机照片/remove.txt'), false)
  await planAndRun(task, state, nas)
  results.push('删除跟随：本机删除后计划删除，确认后才真正执行')
}

async function testGraceDelete(): Promise<void> {
  const { src, nasRoot, nas } = await scenario('grace')
  await write(path.join(src, '旧照片.jpg'), 'OLD', 5)
  const task = makeTask([src], 'grace-delete')
  let state: TaskSyncState = { index: {}, pending: [] }
  const first = await planAndRun(task, state, nas)
  state = first.state

  await fs.rm(path.join(src, '旧照片.jpg'))
  const observing = await planAndRun(task, state, nas, { now: Date.now() })
  assert.equal(observing.plan.deletes.length, 0)
  assert.equal(observing.state.pending.length, 1, '删除应进入观察期')
  assert.ok(await remoteExists(nasRoot, '/备份/本机照片/旧照片.jpg'))
  state = observing.state

  // 模拟 8 天后再次同步
  state.pending[0].deletedAt = Date.now() - 8 * DAY
  const expiredPlan = await planAndRun(task, state, nas, { now: Date.now() })
  assert.equal(expiredPlan.plan.deletes.length, 1)
  assert.equal(expiredPlan.plan.deletes[0].reason, 'grace-expired')
  assert.equal(expiredPlan.plan.requiresConfirmation, true)

  const executed = await planAndRun(task, state, nas, { confirm: true, now: Date.now() })
  assert.equal(executed.summary.deleted, 1)
  assert.equal(await remoteExists(nasRoot, '/备份/本机照片/旧照片.jpg'), false)
  results.push('稳态跟随删除：观察期内保留，超过 7 天才删除')
}

async function testRestoreCancelsPending(): Promise<void> {
  const { src, nasRoot, nas } = await scenario('restore')
  await write(path.join(src, '恢复.jpg'), 'R', 5)
  const task = makeTask([src], 'grace-delete')
  let state: TaskSyncState = { index: {}, pending: [] }
  state = (await planAndRun(task, state, nas)).state
  await fs.rm(path.join(src, '恢复.jpg'))
  const observing = await planAndRun(task, state, nas)
  state = observing.state
  assert.equal(state.pending.length, 1)

  await write(path.join(src, '恢复.jpg'), 'R', 1)
  const restored = await planAndRun(task, state, nas)
  assert.equal(restored.state.pending.length, 0, '恢复文件应取消观察')
  assert.equal(restored.plan.deletes.length, 0)
  assert.ok(await remoteExists(nasRoot, '/备份/本机照片/恢复.jpg'))
  results.push('观察期内恢复文件会取消删除')
}

async function testConflict(): Promise<void> {
  const { src, nasRoot, nas } = await scenario('conflict')
  const local = path.join(src, '冲突.txt')
  await write(local, 'local-v1', 5)
  let state: TaskSyncState = { index: {}, pending: [] }
  const taskSkip = makeTask([src], 'sync-only', { conflictPolicy: 'skip' })
  state = (await planAndRun(taskSkip, state, nas)).state

  await write(local, 'local-v2-longer', 1)
  await write(path.join(nasRoot, '/备份/本机照片/冲突.txt'), 'nas-v2', 0)
  const future = new Date(Date.now() + 10_000)
  await fs.utimes(path.join(nasRoot, '/备份/本机照片/冲突.txt'), future, future)

  const skipped = await planAndRun(taskSkip, state, nas)
  assert.equal(skipped.plan.conflicts.length, 1)
  assert.equal(skipped.plan.copies.length, 0)
  assert.equal(await fs.readFile(path.join(nasRoot, '/备份/本机照片/冲突.txt'), 'utf8'), 'nas-v2')

  const taskWin = makeTask([src], 'sync-only', { conflictPolicy: 'local-wins' })
  const overwritten = await planAndRun(taskWin, state, nas)
  assert.equal(overwritten.summary.copied, 1)
  assert.equal(
    await fs.readFile(path.join(nasRoot, '/备份/本机照片/冲突.txt'), 'utf8'),
    'local-v2-longer'
  )
  results.push('冲突：跳过保留 NAS 版本，本机优先会覆盖')
}

async function testHashAndMissingRemote(): Promise<void> {
  const { src, nasRoot, nas } = await scenario('verify')
  const file = path.join(src, '校验.txt')
  await write(file, '需要哈希校验的内容', 3)
  const task = makeTask([src], 'sync-only', { verifyHash: true })
  let state: TaskSyncState = { index: {}, pending: [] }
  const first = await planAndRun(task, state, nas, { verifyHash: true })
  assert.equal(first.summary.copied, 1)
  state = first.state

  await fs.rm(path.join(nasRoot, '/备份/本机照片/校验.txt'))
  await write(file, '修改后的内容，需要重新上传', 1)
  const repaired = await planAndRun(task, state, nas, { verifyHash: true })
  assert.equal(repaired.plan.copies.length, 1, 'NAS 文件缺失时应重新上传')
  assert.ok(await remoteExists(nasRoot, '/备份/本机照片/校验.txt'))
  results.push('SHA-256 校验与 NAS 文件缺失修复')
}

async function testDemoSeedAndStore(): Promise<void> {
  const userData = path.join(ROOT, 'appdata')
  const store = new AppStore(userData)
  await store.load()
  await ensureDemoData(store, path.join(userData, 'demo-nas'))
  const state = store.buildState(null)
  assert.equal(state.tasks.length, 2, '演示模式应准备两个任务')
  assert.equal(state.pending.length, 2, '演示数据应包含观察中的删除')

  const photos = state.tasks.find((task) => task.name === '照片库')
  assert.ok(photos)
  const nasRoot = path.join(userData, 'demo-nas')
  const adapter = new LocalAdapter(nasRoot)
  const outcome = await buildPlan({
    task: photos,
    state: store.getTaskState(photos.id),
    adapter,
    runId: 'demo-plan',
    now: Date.now()
  })
  assert.equal(photos.sourceAliases?.[photos.sources[0]], '照片库', '别名不应被重复加后缀')
  assert.equal(outcome.plan.copies.length, 4, '演示照片任务应复制 4 个文件')
  assert.equal(outcome.plan.deletes.length, 1, '只有超过观察期的文件进入删除计划')
  assert.equal(outcome.plan.requiresConfirmation, true)

  const summary = await executePlan({
    plan: outcome.plan,
    task: photos,
    state: outcome.state,
    adapter,
    control: { cancelled: false },
    log: () => undefined,
    onProgress: () => undefined
  })
  assert.equal(summary.copied, 4)
  assert.equal(summary.deleted, 1)
  assert.ok(
    await remoteExists(nasRoot, '/家庭备份/照片库/2026-12/雪后阳台.mp4'),
    '新文件应复制到演示 NAS'
  )
  assert.equal(
    await remoteExists(nasRoot, '/家庭备份/照片库/2019/春节合影.JPG'),
    false,
    '观察期已满的文件应删除'
  )
  assert.ok(
    await remoteExists(nasRoot, '/家庭备份/照片库/2020/旧手机导出/IMG_0088.JPG'),
    '观察期未满的文件应保留'
  )
  results.push('演示数据、任务持久化与完整执行链路')
}

async function main(): Promise<void> {
  await fs.rm(ROOT, { recursive: true, force: true })
  await fs.mkdir(ROOT, { recursive: true })
  try {
    await testInitialAndSyncOnly()
    await testDeleteFollow()
    await testGraceDelete()
    await testRestoreCancelsPending()
    await testConflict()
    await testHashAndMissingRemote()
    await testDemoSeedAndStore()
    console.log('\n同步引擎自测通过：')
    for (const line of results) console.log(`  ✓ ${line}`)
  } finally {
    await fs.rm(ROOT, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error('自测失败：', error)
  process.exit(1)
})
