import { ExternalLink, HardDrive, KeyRound, LogOut, ScrollText, ShieldCheck } from 'lucide-react'
import type { JSX } from 'react'
import { PROTOCOL_LABEL } from '../../../shared/types'
import { useApp } from '../components/AppContext'
import { formatBytes, formatDateTime } from '../lib/format'

export function Settings(): JSX.Element {
  const { state, backend, isMock, notify, confirm, refresh } = useApp()
  const connection = state.connection
  if (!connection) return <div />

  const disconnect = async (): Promise<void> => {
    const ok = await confirm({
      title: '断开 NAS 连接？',
      description: '正在运行的同步会停止。任务配置与同步记录会保留，下次启动需要重新输入密码。',
      confirmLabel: '断开连接',
      tone: 'danger'
    })
    if (!ok) return
    try {
      await backend.disconnect()
      await refresh()
      notify('已断开 NAS 连接', 'info')
    } catch (error) {
      notify((error as Error).message, 'error')
    }
  }

  const openLogs = async (): Promise<void> => {
    if (isMock) {
      notify('浏览器预览没有本地日志目录', 'info')
      return
    }
    try {
      await backend.openLogFolder()
    } catch (error) {
      notify((error as Error).message, 'error')
    }
  }

  return (
    <div className="page settings-page">
      <section className="panel settings-panel">
        <header className="panel-head">
          <div>
            <h2>NAS 连接</h2>
            <p>当前会话的连接信息。密码只存在于内存中。</p>
          </div>
          <span className="settings-status">
            <span className="led is-on" />
            在线
          </span>
        </header>
        <dl className="settings-list">
          <div>
            <dt>协议</dt>
            <dd>{PROTOCOL_LABEL[connection.protocol]}</dd>
          </div>
          <div>
            <dt>地址</dt>
            <dd className="mono">{connection.address}</dd>
          </div>
          <div>
            <dt>用户名</dt>
            <dd>{connection.username}</dd>
          </div>
          <div>
            <dt>根目录</dt>
            <dd className="mono">{connection.info.rootLabel || '/'}</dd>
          </div>
          <div>
            <dt>连接时间</dt>
            <dd>{formatDateTime(connection.connectedAt)}</dd>
          </div>
          {typeof connection.info.totalBytes === 'number' && connection.info.totalBytes > 0 ? (
            <div>
              <dt>容量</dt>
              <dd>
                {formatBytes(connection.info.freeBytes ?? 0)} 可用 / {formatBytes(connection.info.totalBytes)}
              </dd>
            </div>
          ) : null}
        </dl>
        <footer className="settings-actions">
          <button type="button" className="btn btn-secondary" onClick={() => void disconnect()}>
            <LogOut size={15} strokeWidth={1.5} />
            断开连接
          </button>
        </footer>
      </section>

      <section className="panel settings-panel">
        <header className="panel-head">
          <div>
            <h2>数据与隐私</h2>
            <p>安仓如何处理你的凭据与日志。</p>
          </div>
          <ShieldCheck size={18} strokeWidth={1.5} className="panel-icon" />
        </header>
        <ul className="settings-notes">
          <li>
            <KeyRound size={16} strokeWidth={1.5} />
            <div>
              <strong>密码不落盘</strong>
              <p>密码只在连接时保存在主进程内存，应用重启后需要重新输入；日志写入前会过滤敏感字段。</p>
            </div>
          </li>
          <li>
            <ScrollText size={16} strokeWidth={1.5} />
            <div>
              <strong>运行日志</strong>
              <p>记录每次复制、删除与失败的原因，按大小自动轮转，不包含密码。</p>
            </div>
          </li>
          <li>
            <HardDrive size={16} strokeWidth={1.5} />
            <div>
              <strong>本地数据</strong>
              <p>任务配置与同步基线保存在应用数据目录；删除任务不会删除 NAS 上的文件。</p>
            </div>
          </li>
        </ul>
        <footer className="settings-actions">
          <button type="button" className="btn btn-ghost" onClick={() => void openLogs()}>
            <ExternalLink size={15} strokeWidth={1.5} />
            打开日志目录
          </button>
        </footer>
      </section>

      <section className="panel settings-panel settings-about">
        <header className="panel-head">
          <div>
            <h2>关于</h2>
            <p>安仓 1.0.0 · 家用电脑与 NAS 的备份同步器</p>
          </div>
        </header>
        <p className="settings-about-text">
          三种删除策略、执行前删除确认、SHA-256 可选校验。界面动效参考 unslop 与 GSAP 的公开规范实现。
          {isMock ? ' 当前是浏览器预览，数据来自内存中的模拟 NAS。' : ''}
        </p>
      </section>
    </div>
  )
}
