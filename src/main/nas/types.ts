import type { NasInfo, NasProtocol, RemoteEntry } from '../../shared/types'

/** 远端文件系统适配器：WebDAV、SFTP 与演示用的本机目录实现同一套接口。 */
export interface NasAdapter {
  readonly protocol: NasProtocol
  readonly info: NasInfo
  /** 真正发起一次连接探测，成功时返回 NAS 信息。 */
  test(): Promise<NasInfo>
  listDir(path: string): Promise<RemoteEntry[]>
  stat(path: string): Promise<RemoteEntry | null>
  mkdir(path: string): Promise<void>
  upload(localPath: string, remotePath: string): Promise<void>
  /** 读取远端文件，用于内容校验；超出上限时由实现抛出错误。 */
  readFile(remotePath: string, maxBytes: number): Promise<Buffer>
  deleteFile(remotePath: string): Promise<void>
  rmdir(remotePath: string): Promise<void>
  dispose(): Promise<void>
}

export const REMOTE_NAME_COLLATOR = new Intl.Collator('zh-Hans-CN', {
  numeric: true,
  sensitivity: 'base'
})

export function sortEntries(entries: RemoteEntry[]): RemoteEntry[] {
  return entries.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'dir' ? -1 : 1
    return REMOTE_NAME_COLLATOR.compare(a.name, b.name)
  })
}
