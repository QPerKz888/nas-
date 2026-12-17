import fs from 'node:fs/promises'
import path from 'node:path'
import type { NasInfo, RemoteEntry } from '../../shared/types'
import { joinRemote, normalizeRemotePath, remoteBaseName } from './paths'
import type { NasAdapter } from './types'
import { sortEntries } from './types'

/**
 * 本机目录适配器：用于「演示 NAS」以及把已挂载的网络盘当作 NAS 根目录。
 * 所有对外路径都是虚拟绝对路径，底层映射到 rootDir 内，避免越界访问。
 */
export class LocalAdapter implements NasAdapter {
  readonly protocol = 'local' as const
  readonly info: NasInfo
  private readonly rootDir: string

  constructor(rootDir: string, addressLabel?: string) {
    this.rootDir = path.resolve(rootDir)
    this.info = {
      protocol: 'local',
      address: addressLabel ?? this.rootDir,
      rootLabel: '/'
    }
  }

  private toFsPath(virtualPath: string): string {
    const normalized = normalizeRemotePath(virtualPath)
    const resolved = path.resolve(this.rootDir, '.' + normalized)
    const relative = path.relative(this.rootDir, resolved)
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error('路径超出 NAS 根目录')
    }
    return resolved
  }

  async test(): Promise<NasInfo> {
    await fs.mkdir(this.rootDir, { recursive: true })
    const stat = await fs.stat(this.rootDir)
    if (!stat.isDirectory()) throw new Error('目标路径不是文件夹')
    let totalBytes: number | undefined
    let freeBytes: number | undefined
    try {
      const fsStat = await fs.statfs(this.rootDir)
      totalBytes = fsStat.blocks * fsStat.bsize
      freeBytes = fsStat.bavail * fsStat.bsize
    } catch {
      // 某些文件系统不支持 statfs，容量信息留空即可
    }
    this.info.totalBytes = totalBytes
    this.info.freeBytes = freeBytes
    return this.info
  }

  async listDir(virtualPath: string): Promise<RemoteEntry[]> {
    const dir = this.toFsPath(virtualPath)
    const dirents = await fs.readdir(dir, { withFileTypes: true })
    const entries: RemoteEntry[] = []
    for (const dirent of dirents) {
      const childVirtual = joinRemote(virtualPath, dirent.name)
      try {
        const stat = await fs.stat(path.join(dir, dirent.name))
        entries.push({
          name: dirent.name,
          path: childVirtual,
          type: stat.isDirectory() ? 'dir' : 'file',
          size: stat.isDirectory() ? 0 : stat.size,
          mtimeMs: stat.mtimeMs
        })
      } catch {
        // 无权限或已消失的条目直接跳过
      }
    }
    return sortEntries(entries)
  }

  async stat(virtualPath: string): Promise<RemoteEntry | null> {
    try {
      const fsPath = this.toFsPath(virtualPath)
      const stat = await fs.stat(fsPath)
      return {
        name: remoteBaseName(virtualPath),
        path: normalizeRemotePath(virtualPath),
        type: stat.isDirectory() ? 'dir' : 'file',
        size: stat.isDirectory() ? 0 : stat.size,
        mtimeMs: stat.mtimeMs
      }
    } catch {
      return null
    }
  }

  async mkdir(virtualPath: string): Promise<void> {
    const normalized = normalizeRemotePath(virtualPath)
    if (normalized === '/') return
    await fs.mkdir(this.toFsPath(normalized), { recursive: true })
  }

  async upload(localPath: string, remotePath: string): Promise<void> {
    const target = this.toFsPath(remotePath)
    await fs.mkdir(path.dirname(target), { recursive: true })
    const tmp = `${target}.ancang-part`
    await fs.copyFile(localPath, tmp)
    await fs.rename(tmp, target)
  }

  async readFile(remotePath: string, maxBytes: number): Promise<Buffer> {
    const target = this.toFsPath(remotePath)
    const stat = await fs.stat(target)
    if (stat.size > maxBytes) {
      throw new Error(`文件超过校验上限（${stat.size} 字节）`)
    }
    return fs.readFile(target)
  }

  async deleteFile(remotePath: string): Promise<void> {
    try {
      await fs.unlink(this.toFsPath(remotePath))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }

  async rmdir(remotePath: string): Promise<void> {
    try {
      await fs.rmdir(this.toFsPath(remotePath))
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ENOTEMPTY') throw error
    }
  }

  async dispose(): Promise<void> {
    // 本机目录无需断开
  }
}
