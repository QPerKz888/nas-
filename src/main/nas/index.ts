import type { ConnectionConfig } from '../../shared/types'
import { LocalAdapter } from './localAdapter'
import { SftpAdapter } from './sftpAdapter'
import type { NasAdapter } from './types'
import { WebDavAdapter } from './webdavAdapter'

export interface AdapterOptions {
  /** 演示模式下使用的本机 NAS 数据目录。 */
  demoRoot?: string
}

export function createAdapter(config: ConnectionConfig, options: AdapterOptions = {}): NasAdapter {
  if (config.demo) {
    if (!options.demoRoot) throw new Error('演示模式缺少数据目录')
    return new LocalAdapter(options.demoRoot, '演示 NAS')
  }
  switch (config.protocol) {
    case 'webdav': {
      const address = config.address.replace(/^webdav:\/\//i, 'http://')
      return new WebDavAdapter(address, config.username, config.password)
    }
    case 'sftp':
      return new SftpAdapter(config.address, config.username, config.password)
    case 'local':
      return new LocalAdapter(config.address, config.address)
    default:
      throw new Error('不支持的连接协议')
  }
}
