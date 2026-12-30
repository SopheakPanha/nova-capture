import { useEffect, useRef, type ReactElement, type ReactNode } from 'react'
import { Icon, type IconName } from './Icon'

export function Switch({
  checked,
  onChange,
  label,
  disabled
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: string
  disabled?: boolean
}): ReactElement {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className="switch t"
      onClick={() => onChange(!checked)}
    />
  )
}

export interface SegOption<T> {
  value: T
  label: string
  icon?: IconName
}

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  label,
  disabled,
  size,
  role = 'radiogroup'
}: {
  value: T
  options: Array<SegOption<T>>
  onChange: (v: T) => void
  label: string
  disabled?: boolean
  size?: 'lg'
  role?: 'radiogroup' | 'tablist'
}): ReactElement {
  const ref = useRef<HTMLDivElement>(null)
  const onKey = (e: React.KeyboardEvent): void => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
    e.preventDefault()
    const i = options.findIndex((o) => o.value === value)
    const d = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1
    const next = options[(i + d + options.length) % options.length]
    onChange(next.value)
    requestAnimationFrame(() => (ref.current?.querySelector('[tabindex="0"]') as HTMLElement | null)?.focus())
  }
  return (
    <div ref={ref} className={`seg${size ? ' ' + size : ''}`} role={role} aria-label={label} onKeyDown={onKey}>
      {options.map((o) => {
        const on = o.value === value
        return (
          <button
            key={String(o.value)}
            type="button"
            role={role === 'tablist' ? 'tab' : 'radio'}
            aria-checked={role === 'radiogroup' ? on : undefined}
            aria-selected={role === 'tablist' ? on : undefined}
            tabIndex={on ? 0 : -1}
            disabled={disabled}
            className="t"
            onClick={() => onChange(o.value)}
          >
            {o.icon && <Icon name={o.icon} size={16} />}
            {o.label}
          </button>
        )
      })}
    </div>
  )
}

export function Select({
  value,
  onChange,
  label,
  children,
  id,
  disabled,
  style
}: {
  value: string
  onChange: (v: string) => void
  label: string
  children: ReactNode
  id?: string
  disabled?: boolean
  style?: React.CSSProperties
}): ReactElement {
  return (
    <div className="select-wrap" style={style}>
      <select id={id} aria-label={id ? undefined : label} className="select t" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {children}
      </select>
      <Icon name="chevronDown" size={14} stroke={2} />
    </div>
  )
}

/** Animated level bars driven by a real 0..1 level (or idle animation when `level` is undefined). */
export function LevelBars({ level, count = 5, color, height = 22 }: { level: number; count?: number; color?: string; height?: number }): ReactElement {
  const weights = [0.55, 0.85, 1, 0.75, 0.6, 0.9, 0.7]
  return (
    <span className="bars" role="img" aria-label={`Input level ${Math.round(level * 100)}%`} style={{ height }}>
      {Array.from({ length: count }, (_, i) => (
        <span
          key={i}
          style={{
            transform: `scaleY(${Math.max(0.12, Math.min(1, level * 1.6 * weights[i % weights.length]))})`,
            background: color
          }}
        />
      ))}
    </span>
  )
}

export function Dialog({ labelledBy, children, onClose, wide }: { labelledBy: string; children: ReactNode; onClose?: () => void; wide?: boolean | 'medium' }): ReactElement {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    const first = ref.current?.querySelector<HTMLElement>('button, a, input, select')
    first?.focus()
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose?.()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      prev?.focus?.()
    }
  }, [onClose])
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div ref={ref} className={wide ? `dialog ${wide === true ? 'wide' : wide}` : 'dialog'} role="dialog" aria-modal="true" aria-labelledby={labelledBy}>
        {children}
      </div>
    </div>
  )
}

export function Toast({ children, onDone, ms = 3200 }: { children: ReactNode; onDone: () => void; ms?: number }): ReactElement {
  useEffect(() => {
    const t = setTimeout(onDone, ms)
    return () => clearTimeout(t)
  }, [onDone, ms])
  return (
    <div className="toast" role="status">
      {children}
    </div>
  )
}

export function Thumb({
  src,
  children,
  className,
  style
}: {
  src: string | null
  children?: ReactNode
  className?: string
  style?: React.CSSProperties
}): ReactElement {
  return (
    <div className={`thumb ${className ?? ''}`} style={style}>
      {src ? (
        <img src={src} alt="" draggable={false} />
      ) : (
        <div className="placeholder">
          <Icon name="record" size={28} stroke={1.4} />
        </div>
      )}
      {children}
    </div>
  )
}
