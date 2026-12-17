import { useGSAP } from '@gsap/react'
import gsap from 'gsap'
import { useEffect, useRef, type JSX } from 'react'
import { createPortal } from 'react-dom'

export function Modal({
  children,
  onClose,
  width = 520,
  className = '',
  labelledBy,
  closeOnBackdrop = true
}: {
  children: React.ReactNode
  onClose: () => void
  width?: number
  className?: string
  labelledBy?: string
  closeOnBackdrop?: boolean
}): JSX.Element {
  const scope = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLDivElement>(null)

  useGSAP(
    () => {
      const mm = gsap.matchMedia()
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.from(scope.current, { opacity: 0, duration: 0.25, ease: 'power2.out' })
        gsap.from(panel.current, {
          opacity: 0,
          y: 10,
          scale: 0.985,
          duration: 0.35,
          ease: 'power2.out'
        })
      })
      return () => mm.revert()
    },
    { scope }
  )

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const node = panel.current
    if (!node) return
    const focusables = node.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
    const first = focusables[0]
    first?.focus()

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        onClose()
        return
      }
      if (event.key !== 'Tab' || focusables.length === 0) return
      const last = focusables[focusables.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      previous?.focus?.()
    }
  }, [onClose])

  return createPortal(
    <div
      className="overlay"
      ref={scope}
      onMouseDown={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className={`modal ${className}`}
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        style={{ width }}
      >
        {children}
      </div>
    </div>,
    document.body
  )
}
