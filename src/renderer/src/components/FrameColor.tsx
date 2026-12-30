import type { ReactElement } from 'react'

export const FRAME_COLORS = [
  { name: 'Cyan', color: '#38CFFF' },
  { name: 'Blue', color: '#1677FF' },
  { name: 'Violet', color: '#7B61FF' },
  { name: 'Pink', color: '#FF5C9A' },
  { name: 'Red', color: '#FF5468' },
  { name: 'Yellow', color: '#F5B544' },
  { name: 'Green', color: '#2FD18B' },
  { name: 'White', color: '#FFFFFF' }
]

/** Color of the webcam's frame: ready-made ones, any color you like, or no frame. */
export function FrameColor({ value, onChange }: { value: string; onChange: (color: string) => void }): ReactElement {
  const custom = !!value && !FRAME_COLORS.some((c) => c.color.toLowerCase() === value.toLowerCase())
  return (
    <div role="group" aria-label="Webcam frame color" className="swatches">
      <button className="swatch none t" aria-label="No frame" title="No frame" aria-pressed={!value} onClick={() => onChange('')} />
      {FRAME_COLORS.map((c) => (
        <button key={c.color} className="swatch t" aria-label={c.name} title={c.name} aria-pressed={value.toLowerCase() === c.color.toLowerCase()} onClick={() => onChange(c.color)} style={{ background: c.color }} />
      ))}
      <label className={`swatch custom t ${custom ? 'on' : ''}`} title="Pick any color" style={custom ? { background: value } : undefined}>
        <input type="color" aria-label="Pick any color" value={value || '#38CFFF'} onChange={(e) => onChange(e.target.value.toUpperCase())} />
      </label>
    </div>
  )
}
