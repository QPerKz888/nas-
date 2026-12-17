import { CheckCircle2, Info, TriangleAlert, X } from 'lucide-react'
import type { JSX } from 'react'

export interface ToastItem {
  id: number
  message: string
  tone: 'info' | 'success' | 'error'
}

const ICONS = {
  info: Info,
  success: CheckCircle2,
  error: TriangleAlert
}

export function Toasts({
  items,
  onDismiss
}: {
  items: ToastItem[]
  onDismiss: (id: number) => void
}): JSX.Element {
  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {items.map((item) => {
        const Icon = ICONS[item.tone]
        return (
          <div key={item.id} className={`toast toast-${item.tone}`}>
            <Icon size={16} strokeWidth={1.5} />
            <span>{item.message}</span>
            <button
              type="button"
              className="toast-close"
              aria-label="关闭提示"
              onClick={() => onDismiss(item.id)}
            >
              <X size={14} strokeWidth={1.5} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
