import { AlertTriangle } from 'lucide-react'
import { useEffect, useState, type JSX } from 'react'
import { Modal } from './Modal'
import type { ConfirmOptions } from './AppContext'

export interface PendingConfirm extends ConfirmOptions {
  resolve: (value: boolean) => void
}

export function ConfirmDialog({
  pending,
  onSettled
}: {
  pending: PendingConfirm
  onSettled: () => void
}): JSX.Element {
  const [checked, setChecked] = useState(false)
  const danger = pending.tone === 'danger'
  const needsAck = Boolean(pending.acknowledge)

  useEffect(() => {
    setChecked(false)
  }, [pending])

  const close = (value: boolean): void => {
    pending.resolve(value)
    onSettled()
  }

  return (
    <Modal
      onClose={() => close(false)}
      width={480}
      labelledBy="confirm-title"
      className={danger ? 'confirm-dialog confirm-danger' : 'confirm-dialog'}
    >
      <div className="confirm-head">
        <span className={`confirm-icon ${danger ? 'is-danger' : ''}`}>
          <AlertTriangle size={18} strokeWidth={1.5} />
        </span>
        <div>
          <h2 id="confirm-title">{pending.title}</h2>
          {pending.description ? <p>{pending.description}</p> : null}
        </div>
      </div>

      {pending.details && pending.details.length > 0 ? (
        <dl className="confirm-details">
          {pending.details.map((item) => (
            <div key={item.label}>
              <dt>{item.label}</dt>
              <dd className={item.muted ? 'is-muted' : ''}>{item.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {needsAck ? (
        <label className="confirm-ack">
          <input
            type="checkbox"
            checked={checked}
            onChange={(event) => setChecked(event.target.checked)}
          />
          <span>{pending.acknowledge}</span>
        </label>
      ) : null}

      <div className="confirm-actions">
        <button type="button" className="btn btn-ghost" onClick={() => close(false)}>
          {pending.cancelLabel ?? '取消'}
        </button>
        <button
          type="button"
          className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}
          disabled={needsAck && !checked}
          onClick={() => close(true)}
        >
          {pending.confirmLabel ?? '确认'}
        </button>
      </div>
    </Modal>
  )
}
