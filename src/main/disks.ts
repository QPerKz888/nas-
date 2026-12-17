import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { DiskInfo } from '../shared/types'

const REAL_FS = new Set([
  'ext2',
  'ext3',
  'ext4',
  'btrfs',
  'xfs',
  'vfat',
  'exfat',
  'ntfs',
  'ntfs3',
  'fuseblk',
  'apfs',
  'hfs',
  'hfsplus',
  'zfs',
  'f2fs'
])

async function capacity(target: string): Promise<{ totalBytes: number; freeBytes: number }> {
  try {
    const stat = await fs.statfs(target)
    return { totalBytes: stat.blocks * stat.bsize, freeBytes: stat.bavail * stat.bsize }
  } catch {
    return { totalBytes: 0, freeBytes: 0 }
  }
}

async function exists(target: string): Promise<boolean> {
  try {
    const stat = await fs.stat(target)
    return stat.isDirectory()
  } catch {
    return false
  }
}

async function windowsDisks(): Promise<DiskInfo[]> {
  const disks: DiskInfo[] = []
  for (let code = 65; code <= 90; code += 1) {
    const letter = String.fromCharCode(code)
    if (letter === 'A' || letter === 'B') continue
    const root = `${letter}:\\`
    if (!(await exists(root))) continue
    const { totalBytes, freeBytes } = await capacity(root)
    disks.push({
      path: root,
      label: `${letter} 盘`,
      totalBytes,
      freeBytes,
      kind: '本机磁盘'
    })
  }
  return disks
}

async function macDisks(): Promise<DiskInfo[]> {
  const disks: DiskInfo[] = []
  const seen = new Set<string>()
  const push = async (target: string, label: string, kind: string): Promise<void> => {
    if (seen.has(target) || !(await exists(target))) return
    seen.add(target)
    const { totalBytes, freeBytes } = await capacity(target)
    disks.push({ path: target, label, totalBytes, freeBytes, kind })
  }
  await push('/', '系统盘', '本机磁盘')
  try {
    const volumes = await fs.readdir('/Volumes')
    for (const volume of volumes) {
      await push(path.join('/Volumes', volume), volume, '外接磁盘')
    }
  } catch {
    // 没有 /Volumes 时忽略
  }
  await push(os.homedir(), '主目录', '文件夹')
  return disks
}

function mountLabel(mount: string): string {
  if (mount === '/') return '系统盘'
  if (mount === os.homedir()) return '主目录'
  const base = path.basename(mount)
  return base || mount
}

async function linuxDisks(): Promise<DiskInfo[]> {
  const mounts: Array<{ mount: string; kind: string }> = []
  const seen = new Set<string>()
  try {
    const content = await fs.readFile('/proc/mounts', 'utf8')
    for (const line of content.split('\n')) {
      const [, rawMount, fsType] = line.split(' ')
      if (!rawMount || !fsType || !REAL_FS.has(fsType)) continue
      const mount = rawMount.replace(/\\040/g, ' ').replace(/\\011/g, '\t')
      if (
        mount.startsWith('/boot') ||
        mount.startsWith('/proc') ||
        mount.startsWith('/sys') ||
        mount.startsWith('/dev') ||
        mount.startsWith('/run') ||
        mount.startsWith('/snap') ||
        mount.startsWith('/var/lib')
      ) {
        continue
      }
      if (seen.has(mount)) continue
      seen.add(mount)
      const kind = mount.startsWith('/media') || mount.startsWith('/mnt') ? '外接磁盘' : '本机磁盘'
      mounts.push({ mount, kind })
    }
  } catch {
    // 非 Linux 或无法读取挂载表
  }

  const disks: DiskInfo[] = []
  const push = async (target: string, kind: string): Promise<void> => {
    if (!(await exists(target))) return
    const { totalBytes, freeBytes } = await capacity(target)
    disks.push({
      path: target,
      label: mountLabel(target),
      totalBytes,
      freeBytes,
      kind
    })
  }
  for (const item of mounts.sort((a, b) => a.mount.length - b.mount.length)) {
    await push(item.mount, item.kind)
  }
  if (!disks.some((disk) => disk.path === '/')) await push('/', '本机磁盘')
  const home = os.homedir()
  if (home !== '/' && !disks.some((disk) => disk.path === home)) {
    await push(home, '文件夹')
  }
  return disks
}

/** 列出可用于作为同步源的本机磁盘与常用目录。 */
export async function listDisks(): Promise<DiskInfo[]> {
  if (process.platform === 'win32') return windowsDisks()
  if (process.platform === 'darwin') return macDisks()
  return linuxDisks()
}
