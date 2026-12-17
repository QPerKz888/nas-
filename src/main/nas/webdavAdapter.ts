import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import type { NasInfo, RemoteEntry } from '../../shared/types'
import { normalizeRemotePath, parentRemote, remoteBaseName } from './paths'
import type { NasAdapter } from './types'
import { sortEntries } from './types'

const PROPFIND_BODY = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:resourcetype/>
    <d:getcontentlength/>
    <d:getlastmodified/>
  </d:prop>
</d:propfind>`

interface DavItem {
  path: string
  type: 'file' | 'dir'
  size: number
  mtimeMs: number
}

function encodeVirtualPath(virtualPath: string): string {
  const normalized = normalizeRemotePath(virtualPath)
  if (normalized === '/') return ''
  return normalized
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

/**
 * 轻量 WebDAV 客户端，仅实现同步需要的操作（PROPFIND / MKCOL / PUT / GET / DELETE）。
 * 使用 Node 内置 fetch，无需额外依赖。
 */
export class WebDavAdapter implements NasAdapter {
  readonly protocol = 'webdav' as const
  readonly info: NasInfo
  private readonly baseUrl: string
  private readonly basePathname: string
  private readonly authHeader?: string

  constructor(address: string, username: string, password: string) {
    const withScheme = /^https?:\/\//i.test(address) ? address : `http://${address}`
    let url: URL
    try {
      url = new URL(withScheme)
    } catch {
      throw new Error('NAS 地址格式不正确，示例：https://nas.local:5006/home')
    }
    url.pathname = url.pathname.replace(/\/+$/, '')
    this.baseUrl = url.toString().replace(/\/+$/, '')
    this.basePathname = url.pathname.replace(/\/+$/, '')
    if (username) {
      this.authHeader = 'Basic ' + Buffer.from(`${username}:${password}`, 'utf8').toString('base64')
    }
    this.info = {
      protocol: 'webdav',
      address: this.baseUrl,
      rootLabel: '/'
    }
  }

  private urlFor(virtualPath: string): string {
    const encoded = encodeVirtualPath(virtualPath)
    return encoded ? `${this.baseUrl}/${encoded}` : this.baseUrl
  }

  private mapHref(href: string): string | null {
    try {
      const resolved = new URL(href, this.baseUrl)
      let pathname = decodeURIComponent(resolved.pathname)
      if (this.basePathname && pathname.startsWith(this.basePathname)) {
        pathname = pathname.slice(this.basePathname.length)
      }
      return normalizeRemotePath(pathname || '/')
    } catch {
      return null
    }
  }

  private async request(
    virtualPath: string,
    init: RequestInit,
    timeoutMs = 30_000
  ): Promise<Response> {
    const headers = new Headers(init.headers)
    if (this.authHeader) headers.set('Authorization', this.authHeader)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      return await fetch(this.urlFor(virtualPath), {
        ...init,
        headers,
        signal: controller.signal
      })
    } catch (error) {
      if ((error as Error).name === 'AbortError') {
        throw new Error('访问 NAS 超时，请检查网络或地址')
      }
      throw new Error(`无法访问 NAS：${(error as Error).message}`)
    } finally {
      clearTimeout(timer)
    }
  }

  private async propfind(virtualPath: string, depth: '0' | '1'): Promise<DavItem[]> {
    const response = await this.request(virtualPath, {
      method: 'PROPFIND',
      headers: {
        Depth: depth,
        'Content-Type': 'application/xml; charset=utf-8'
      },
      body: PROPFIND_BODY
    })
    if (response.status === 401) throw new Error('用户名或密码不正确')
    if (response.status === 403) throw new Error('没有访问该目录的权限')
    if (response.status === 404) return []
    if (response.status !== 207) {
      throw new Error(`NAS 返回异常状态（${response.status}）`)
    }
    const xml = await response.text()
    return this.parseMultiStatus(xml)
  }

  private parseMultiStatus(xml: string): DavItem[] {
    const items: DavItem[] = []
    const blocks = xml.match(/<(?:[\w-]+:)?response\b[\s\S]*?<\/(?:[\w-]+:)?response>/gi) ?? []
    for (const block of blocks) {
      const href = /<(?:[\w-]+:)?href\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?href>/i.exec(block)?.[1]
      if (!href) continue
      const mapped = this.mapHref(href.trim())
      if (!mapped) continue
      const isDir = /<(?:[\w-]+:)?collection\b/i.test(block)
      const sizeText = /<(?:[\w-]+:)?getcontentlength\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?getcontentlength>/i.exec(block)?.[1]
      const modifiedText = /<(?:[\w-]+:)?getlastmodified\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?getlastmodified>/i.exec(block)?.[1]
      const mtime = modifiedText ? Date.parse(modifiedText.trim()) : 0
      items.push({
        path: mapped,
        type: isDir ? 'dir' : 'file',
        size: isDir ? 0 : Number(sizeText?.trim() || 0) || 0,
        mtimeMs: Number.isFinite(mtime) ? mtime : 0
      })
    }
    return items
  }

  async test(): Promise<NasInfo> {
    const items = await this.propfind('/', '0')
    if (items.length === 0) {
      throw new Error('已连接，但根目录不可读，请检查地址中的共享目录')
    }
    return this.info
  }

  async listDir(path: string): Promise<RemoteEntry[]> {
    const normalized = normalizeRemotePath(path)
    const items = await this.propfind(normalized, '1')
    const entries: RemoteEntry[] = []
    for (const item of items) {
      if (item.path === normalized) continue
      entries.push({
        name: remoteBaseName(item.path),
        path: item.path,
        type: item.type,
        size: item.size,
        mtimeMs: item.mtimeMs
      })
    }
    return sortEntries(entries)
  }

  async stat(path: string): Promise<RemoteEntry | null> {
    const normalized = normalizeRemotePath(path)
    const items = await this.propfind(normalized, '0')
    const item = items.find((entry) => entry.path === normalized) ?? items[0]
    if (!item) return null
    return {
      name: remoteBaseName(normalized),
      path: normalized,
      type: item.type,
      size: item.size,
      mtimeMs: item.mtimeMs
    }
  }

  async mkdir(path: string): Promise<void> {
    const normalized = normalizeRemotePath(path)
    if (normalized === '/') return
    const response = await this.request(normalized, { method: 'MKCOL' })
    if (response.status === 201 || response.status === 200) return
    if (response.status === 405) return
    if (response.status === 401) throw new Error('用户名或密码不正确')
    if (response.status === 409) {
      await this.mkdir(parentRemote(normalized))
      const retry = await this.request(normalized, { method: 'MKCOL' })
      if (retry.status === 201 || retry.status === 405) return
    }
    throw new Error(`创建目录失败（${response.status}）：${normalized}`)
  }

  async upload(localPath: string, remotePath: string): Promise<void> {
    const stat = await fs.stat(localPath)
    const init = {
      method: 'PUT',
      // Node 的 fetch 需要显式声明流式请求体
      body: createReadStream(localPath),
      headers: {
        'Content-Length': String(stat.size),
        'Content-Type': 'application/octet-stream'
      },
      duplex: 'half'
    } as unknown as RequestInit
    const response = await this.request(remotePath, init, 30 * 60_000)
    if (response.status === 401) throw new Error('用户名或密码不正确')
    if (!response.ok) {
      throw new Error(`上传失败（${response.status}）：${remoteBaseName(remotePath)}`)
    }
    // 必须消费响应体，避免连接悬挂
    await response.arrayBuffer().catch(() => undefined)
  }

  async readFile(remotePath: string, maxBytes: number): Promise<Buffer> {
    const remoteStat = await this.stat(remotePath)
    if (!remoteStat) throw new Error('远端文件不存在')
    if (remoteStat.size > maxBytes) throw new Error('文件超过校验上限')
    const response = await this.request(remotePath, { method: 'GET' }, 10 * 60_000)
    if (!response.ok) throw new Error(`读取远端文件失败（${response.status}）`)
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.byteLength > maxBytes) throw new Error('文件超过校验上限')
    return buffer
  }

  async deleteFile(remotePath: string): Promise<void> {
    const response = await this.request(remotePath, { method: 'DELETE' })
    if (response.status === 404) return
    if (response.status === 401) throw new Error('用户名或密码不正确')
    if (!response.ok && response.status !== 204) {
      throw new Error(`删除远端文件失败（${response.status}）：${remoteBaseName(remotePath)}`)
    }
  }

  async rmdir(remotePath: string): Promise<void> {
    const response = await this.request(remotePath, { method: 'DELETE' })
    if (response.status === 404 || response.status === 409) return
    if (!response.ok && response.status !== 204) {
      throw new Error(`删除远端目录失败（${response.status}）`)
    }
  }

  async dispose(): Promise<void> {
    // fetch 无持久连接需要关闭
  }
}

