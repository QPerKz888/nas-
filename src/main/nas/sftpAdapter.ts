import path from 'node:path'
import { Client, type SFTPWrapper, type Stats } from 'ssh2'
import type { NasInfo, RemoteEntry } from '../../shared/types'
import { joinRemote, normalizeRemotePath, parentRemote, remoteBaseName } from './paths'
import type { NasAdapter } from './types'
import { sortEntries } from './types'

interface ParsedAddress {
  host: string
  port: number
  basePath: string
}

function parseAddress(address: string): ParsedAddress {
  const trimmed = address.trim()
  if (!trimmed) throw new Error('请填写 NAS 地址')
  if (/^sftp:\/\//i.test(trimmed)) {
    const url = new URL(trimmed)
    return {
      host: url.hostname,
      port: url.port ? Number(url.port) : 22,
      basePath: normalizeRemotePath(decodeURIComponent(url.pathname || '/'))
    }
  }
  const withoutScheme = trimmed.replace(/^\/+/, '')
  const slash = withoutScheme.indexOf('/')
  const hostPart = slash === -1 ? withoutScheme : withoutScheme.slice(0, slash)
  const basePath = slash === -1 ? '/' : normalizeRemotePath(withoutScheme.slice(slash))
  const [host, portText] = hostPart.split(':')
  return {
    host,
    port: portText ? Number(portText) : 22,
    basePath
  }
}

/** 基于 ssh2 的 SFTP 适配器，支持密码认证。 */
export class SftpAdapter implements NasAdapter {
  readonly protocol = 'sftp' as const
  readonly info: NasInfo
  private readonly address: ParsedAddress
  private readonly username: string
  private readonly password: string
  private client?: Client
  private sftp?: SFTPWrapper
  private connecting?: Promise<SFTPWrapper>

  constructor(address: string, username: string, password: string) {
    this.address = parseAddress(address)
    if (!this.address.host) throw new Error('NAS 地址中缺少主机名')
    this.username = username
    this.password = password
    this.info = {
      protocol: 'sftp',
      address: `sftp://${this.address.host}${this.address.port !== 22 ? ':' + this.address.port : ''}${this.address.basePath === '/' ? '' : this.address.basePath}`,
      rootLabel: this.address.basePath
    }
  }

  private toRemoteFsPath(virtualPath: string): string {
    const normalized = normalizeRemotePath(virtualPath)
    if (this.address.basePath === '/') return normalized
    if (normalized === '/') return this.address.basePath
    return joinRemote(this.address.basePath, normalized)
  }

  private async ensureSftp(): Promise<SFTPWrapper> {
    if (this.sftp) return this.sftp
    if (this.connecting) return this.connecting
    this.connecting = new Promise<SFTPWrapper>((resolve, reject) => {
      const client = new Client()
      this.client = client
      let settled = false
      const fail = (error: Error): void => {
        if (settled) return
        settled = true
        client.end()
        this.client = undefined
        this.connecting = undefined
        const message = error.message || String(error)
        if (/authentication/i.test(message)) {
          reject(new Error('用户名或密码不正确'))
        } else if (/ECONNREFUSED|EHOSTUNREACH|ENETUNREACH/i.test(message)) {
          reject(new Error('无法连接 NAS，请检查地址与网络'))
        } else if (/timed out|ETIMEDOUT/i.test(message)) {
          reject(new Error('连接 NAS 超时，请检查地址与网络'))
        } else {
          reject(new Error(`SFTP 连接失败：${message}`))
        }
      }
      client.on('ready', () => {
        client.sftp((error, sftp) => {
          if (error) {
            fail(error)
            return
          }
          settled = true
          this.sftp = sftp
          this.connecting = undefined
          resolve(sftp)
        })
      })
      client.on('error', fail)
      client.on('close', () => {
        this.sftp = undefined
        this.client = undefined
        if (!settled) fail(new Error('连接被关闭'))
      })
      try {
        client.connect({
          host: this.address.host,
          port: this.address.port,
          username: this.username,
          password: this.password,
          readyTimeout: 15_000,
          keepaliveInterval: 15_000
        })
      } catch (error) {
        fail(error as Error)
      }
    })
    return this.connecting
  }

  async test(): Promise<NasInfo> {
    const sftp = await this.ensureSftp()
    await new Promise<void>((resolve, reject) => {
      sftp.realpath(this.address.basePath, (error) => {
        if (error) reject(new Error('已连接，但无法进入 NAS 根目录'))
        else resolve()
      })
    })
    return this.info
  }

  async listDir(virtualPath: string): Promise<RemoteEntry[]> {
    const sftp = await this.ensureSftp()
    const remoteDir = this.toRemoteFsPath(virtualPath)
    const list = await new Promise<Array<{ filename: string; attrs: Stats }>>((resolve, reject) => {
      sftp.readdir(remoteDir, (error, entries) => {
        if (error) reject(new Error(`读取目录失败：${remoteBaseName(virtualPath)}`))
        else resolve(entries as Array<{ filename: string; attrs: Stats }>)
      })
    })
    return sortEntries(
      list
        .filter((entry) => entry.filename !== '.' && entry.filename !== '..')
        .map((entry) => ({
          name: entry.filename,
          path: joinRemote(virtualPath, entry.filename),
          type: entry.attrs.isDirectory() ? 'dir' : 'file',
          size: entry.attrs.isDirectory() ? 0 : entry.attrs.size,
          mtimeMs: entry.attrs.mtime * 1000
        }))
    )
  }

  async stat(virtualPath: string): Promise<RemoteEntry | null> {
    const sftp = await this.ensureSftp()
    const remotePath = this.toRemoteFsPath(virtualPath)
    try {
      const stats = await new Promise<Stats>((resolve, reject) => {
        sftp.stat(remotePath, (error, value) => {
          if (error) reject(error)
          else resolve(value)
        })
      })
      return {
        name: remoteBaseName(virtualPath),
        path: normalizeRemotePath(virtualPath),
        type: stats.isDirectory() ? 'dir' : 'file',
        size: stats.isDirectory() ? 0 : stats.size,
        mtimeMs: stats.mtime * 1000
      }
    } catch (error) {
      if ((error as { code?: number }).code === 2) return null
      throw new Error(`读取远端信息失败：${remoteBaseName(virtualPath)}`)
    }
  }

  async mkdir(virtualPath: string): Promise<void> {
    const sftp = await this.ensureSftp()
    const normalized = normalizeRemotePath(virtualPath)
    if (normalized === '/') return
    const segments = normalized.split('/').filter(Boolean)
    let currentVirtual = ''
    for (const segment of segments) {
      currentVirtual += '/' + segment
      const remotePath = this.toRemoteFsPath(currentVirtual)
      const exists = await new Promise<boolean>((resolve) => {
        sftp.stat(remotePath, (error) => resolve(!error))
      })
      if (exists) continue
      await new Promise<void>((resolve, reject) => {
        sftp.mkdir(remotePath, (error) => {
          if (error) reject(new Error(`创建目录失败：${segment}`))
          else resolve()
        })
      })
    }
  }

  async upload(localPath: string, remotePath: string): Promise<void> {
    const sftp = await this.ensureSftp()
    await this.mkdir(parentRemote(remotePath))
    const remote = this.toRemoteFsPath(remotePath)
    await new Promise<void>((resolve, reject) => {
      sftp.fastPut(localPath, remote, (error: Error | null | undefined) => {
        if (error) reject(new Error(`上传失败：${path.basename(localPath)}`))
        else resolve()
      })
    })
  }

  async readFile(remotePath: string, maxBytes: number): Promise<Buffer> {
    const sftp = await this.ensureSftp()
    const remote = this.toRemoteFsPath(remotePath)
    const remoteStat = await this.stat(remotePath)
    if (!remoteStat) throw new Error('远端文件不存在')
    if (remoteStat.size > maxBytes) throw new Error('文件超过校验上限')
    return new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = []
      let total = 0
      const stream = sftp.createReadStream(remote)
      stream.on('data', (chunk: Buffer) => {
        total += chunk.length
        if (total > maxBytes) {
          stream.destroy(new Error('文件超过校验上限'))
          return
        }
        chunks.push(chunk)
      })
      stream.on('error', (error: Error) =>
        reject(new Error(`读取远端文件失败：${error.message}`))
      )
      stream.on('end', () => resolve(Buffer.concat(chunks)))
    })
  }

  async deleteFile(remotePath: string): Promise<void> {
    const sftp = await this.ensureSftp()
    await new Promise<void>((resolve, reject) => {
      sftp.unlink(this.toRemoteFsPath(remotePath), (error: Error | null | undefined) => {
        if (!error || (error as { code?: number }).code === 2) resolve()
        else reject(new Error(`删除远端文件失败：${remoteBaseName(remotePath)}`))
      })
    })
  }

  async rmdir(remotePath: string): Promise<void> {
    const sftp = await this.ensureSftp()
    await new Promise<void>((resolve) => {
      sftp.rmdir(this.toRemoteFsPath(remotePath), () => resolve())
    })
  }

  async dispose(): Promise<void> {
    this.sftp = undefined
    this.connecting = undefined
    this.client?.end()
    this.client = undefined
  }
}

