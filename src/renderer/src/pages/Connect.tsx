import { useGSAP } from '@gsap/react'
import gsap from 'gsap'
import { ArrowRight, Check, Eye, EyeOff, Loader2 } from 'lucide-react'
import { useRef, useState, type FormEvent, type JSX } from 'react'
import type { AppState, BackendApi, ConnectionMemory, NasProtocol } from '../../../shared/types'
import { PROTOCOL_LABEL } from '../../../shared/types'

const PROTOCOLS: NasProtocol[] = ['webdav', 'sftp', 'local']

const PLACEHOLDER: Record<NasProtocol, string> = {
  webdav: 'https://nas.local:5006/home',
  sftp: '192.168.1.20:22/volume1',
  local: '/Volumes/nas'
}

const ADDRESS_HINT: Record<NasProtocol, string> = {
  webdav: '填写 NAS 的 WebDAV 地址，可带共享目录路径',
  sftp: '主机或 sftp:// 地址，可在末尾指定根目录',
  local: '填写已挂载的网络盘或本机目录，用于离线试用'
}

export function Connect({
  backend,
  lastConnection,
  onConnected
}: {
  backend: BackendApi
  lastConnection: ConnectionMemory | null
  onConnected: (state: AppState) => void
}): JSX.Element {
  const scope = useRef<HTMLDivElement>(null)
  const [protocol, setProtocol] = useState<NasProtocol>(lastConnection?.protocol ?? 'webdav')
  const [address, setAddress] = useState(lastConnection?.address ?? '')
  const [username, setUsername] = useState(lastConnection?.username ?? '')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [demoBusy, setDemoBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useGSAP(
    () => {
      const mm = gsap.matchMedia()
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        const tl = gsap.timeline({ defaults: { ease: 'power2.out' } })
        tl.from('.connect-brand', { opacity: 0, y: -6, duration: 0.4 })
          .from(
            '.connect-copy > *',
            { opacity: 0, y: 12, duration: 0.5, stagger: 0.06 },
            '-=0.25'
          )
          .from(
            '.connect-visual .device-stage',
            { opacity: 0, y: 18, duration: 0.8 },
            '-=0.55'
          )
          .from('.connect-visual .device-caption', { opacity: 0, duration: 0.4 }, '-=0.3')
      })
      return () => mm.revert()
    },
    { scope }
  )

  const needsAuth = protocol !== 'local'

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    setError(null)
    if (!address.trim()) {
      setError('请填写 NAS 地址')
      return
    }
    if (needsAuth && !username.trim()) {
      setError('请填写用户名')
      return
    }
    if (needsAuth && !password) {
      setError('请填写密码')
      return
    }
    setBusy(true)
    try {
      const result = await backend.connect({
        protocol,
        address: address.trim(),
        username: username.trim(),
        password
      })
      if (!result.ok || !result.state) {
        setError(result.error ?? '连接失败')
        return
      }
      onConnected(result.state)
    } catch (connectError) {
      setError((connectError as Error).message)
    } finally {
      setBusy(false)
      setPassword('')
    }
  }

  const enterDemo = async (): Promise<void> => {
    setError(null)
    setDemoBusy(true)
    try {
      const result = await backend.connect({
        protocol: 'local',
        address: '',
        username: '',
        password: '',
        demo: true
      })
      if (!result.ok || !result.state) {
        setError(result.error ?? '演示数据加载失败')
        return
      }
      onConnected(result.state)
    } catch (demoError) {
      setError((demoError as Error).message)
    } finally {
      setDemoBusy(false)
    }
  }

  return (
    <div className="connect" ref={scope}>
      <header className="connect-brand">
        <span className="brand-mark" aria-hidden="true">
          <span />
          <span />
          <span />
        </span>
        <span className="brand-text">
          <strong>安仓</strong>
          <em>家用备份同步</em>
        </span>
      </header>

      <main className="connect-main">
        <section className="connect-copy">
          <p className="eyebrow">家用电脑 · NAS</p>
          <h1>
            把本机的文件
            <br />
            安稳地收进 NAS
          </h1>
          <p className="lead">
            连接家里的 NAS，勾选磁盘或文件夹，选好目标目录。之后每次同步，都按你设定的删除策略执行。
          </p>
          <ul className="connect-points">
            <li>
              <Check size={15} strokeWidth={2} />
              三种删除策略，观察期内删除可撤销
            </li>
            <li>
              <Check size={15} strokeWidth={2} />
              每个删除动作都要经过确认
            </li>
            <li>
              <Check size={15} strokeWidth={2} />
              密码只保存在内存，不写入日志
            </li>
          </ul>

          <form className="connect-form" onSubmit={submit}>
            <div className="segmented" role="group" aria-label="连接协议">
              {PROTOCOLS.map((item) => (
                <button
                  key={item}
                  type="button"
                  className={protocol === item ? 'is-active' : ''}
                  aria-pressed={protocol === item}
                  onClick={() => {
                    setProtocol(item)
                    setError(null)
                  }}
                >
                  {PROTOCOL_LABEL[item]}
                </button>
              ))}
            </div>

            <label className="field">
              <span className="field-label">NAS 地址</span>
              <input
                type="text"
                value={address}
                placeholder={PLACEHOLDER[protocol]}
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => setAddress(event.target.value)}
              />
              <span className="field-hint">{ADDRESS_HINT[protocol]}</span>
            </label>

            {needsAuth ? (
              <div className="field-row">
                <label className="field">
                  <span className="field-label">用户名</span>
                  <input
                    type="text"
                    value={username}
                    placeholder="NAS 登录账号"
                    autoComplete="username"
                    spellCheck={false}
                    onChange={(event) => setUsername(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span className="field-label">密码</span>
                  <span className="input-with-action">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      placeholder="登录密码"
                      autoComplete="current-password"
                      onChange={(event) => setPassword(event.target.value)}
                    />
                    <button
                      type="button"
                      className="input-action"
                      aria-label={showPassword ? '隐藏密码' : '显示密码'}
                      onClick={() => setShowPassword((value) => !value)}
                    >
                      {showPassword ? (
                        <EyeOff size={16} strokeWidth={1.5} />
                      ) : (
                        <Eye size={16} strokeWidth={1.5} />
                      )}
                    </button>
                  </span>
                </label>
              </div>
            ) : null}

            {error ? (
              <p className="form-error" role="alert">
                {error}
              </p>
            ) : null}

            <button type="submit" className="btn btn-primary btn-connect" disabled={busy || demoBusy}>
              {busy ? <Loader2 size={16} strokeWidth={1.5} className="spin" /> : null}
              {busy ? '正在连接' : '连接 NAS'}
              {!busy ? <ArrowRight size={16} strokeWidth={1.5} /> : null}
            </button>
          </form>

          <div className="demo-entry">
            <span>没有可用的 NAS？</span>
            <button type="button" onClick={() => void enterDemo()} disabled={busy || demoBusy}>
              {demoBusy ? <Loader2 size={14} strokeWidth={1.5} className="spin" /> : null}
              使用演示数据进入
            </button>
          </div>
          <p className="fineprint">
            支持 WebDAV 与 SFTP。若 NAS 只开放了 SMB，请先在 NAS 管理后台启用 WebDAV。
          </p>
        </section>

        <aside className="connect-visual" aria-hidden="true">
          <div className="device-stage">
            <div className="nas-tower">
              <div className="nas-bays">
                {[1, 2, 3, 4].map((bay) => (
                  <div className="nas-bay" key={bay}>
                    <span className="bay-index">0{bay}</span>
                    <span className="bay-handle" />
                    <span className={`led ${bay === 4 ? 'is-idle' : 'is-on'}`} />
                  </div>
                ))}
              </div>
              <div className="nas-face">
                <span className="nas-wordmark">安仓 · NAS</span>
                <span className="nas-vents">
                  {Array.from({ length: 12 }).map((_, index) => (
                    <i key={index} />
                  ))}
                </span>
                <span className="nas-status">
                  <span className="led is-on" />
                  <span className="led is-on" />
                  <span className="led is-idle" />
                </span>
              </div>
            </div>
            <div className="device-shadow" />
          </div>
          <div className="device-caption">
            <span>家庭 NAS</span>
            <span className="device-caption-divider" />
            <span>4 盘位 · WebDAV / SFTP</span>
          </div>
        </aside>
      </main>

      <footer className="connect-foot">
        <span>安仓 1.0.0</span>
        <span>WebDAV · SFTP</span>
      </footer>
    </div>
  )
}
