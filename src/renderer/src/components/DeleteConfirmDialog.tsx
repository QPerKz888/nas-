import { AlertTriangle, Trash2 } from 'lucide-react'
import { useState, type JSX } from 'react'
import type { SyncPlan } from '../../../shared/types'
import { MODE_LABEL } from '../../../shared/types'
import { basename, formatBytes } from '../lib/format'
import { Modal } from './Modal'

export function DeleteConfirmDialog({
  plan,
  onCancel,
  onConfirm
}: {
  plan: SyncPlan
  onCancel: () => void
  onConfirm: () => void
}): JSX.Element {
  const [checked, setChecked] = useState(false)
  const total = plan.deletes.reduce((sum, item) => sum + item.size, 0)

  return (
    <Modal
      width={560}
      onClose={onCancel}
      labelledBy="delete-title"
      className="delete-dialog"
      closeOnBackdrop={false}
    >
      <div className="delete-head">
        <span className="delete-icon">
          <AlertTriangle size={18} strokeWidth={1.5} />
        </span>
        <div>
          <h2 id="delete-title">确认删除 NAS 上的 {plan.deletes.length} 个文件</h2>
          <p>
            任务「{plan.taskName}」使用「{MODE_LABEL[plan.mode]}」。以下文件会从 NAS 目标目录中移除，删除后无法通过安仓恢复。
          </p>
        </div>
      </div>

      <div className="delete-summary">
        <span>
          <strong>{plan.deletes.length}</strong> 个文件
        </span>
        <span className="mono">{formatBytes(total)}</span>
        <span className="delete-pending-note">
          本次同时复制 {plan.totals.copyCount} 个文件
        </span>
      </div>

      <ul className="delete-list">
        {plan.deletes.map((item) => (
          <li key={item.key}>
            <span className="delete-file">
              <Trash2 size={14} strokeWidth={1.5} />
              <span className="delete-file-name">{basename(item.remotePath)}</span>
            </span>
            <span className="delete-file-meta">
              <span className="delete-reason">
                {item.reason === 'grace-expired' ? '观察期已满' : '本机已删除'}
              </span>
              <span className="mono">{formatBytes(item.size)}</span>
            </span>
            <span className="delete-path mono" title={item.remotePath}>
              {item.remotePath}
            </span>
          </li>
        ))}
      </ul>

      <label className="confirm-ack">
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => setChecked(event.target.checked)}
        />
        <span>我已核对清单，确认从 NAS 删除这 {plan.deletes.length} 个文件</span>
      </label>

      <div className="confirm-actions">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          暂不删除
        </button>
        <button
          type="button"
          className="btn btn-danger"
          disabled={!checked}
          onClick={onConfirm}
        >
          <Trash2 size={15} strokeWidth={1.5} />
          确认删除并继续
        </button>
      </div>
    </Modal>
  )
}
