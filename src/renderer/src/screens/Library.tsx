import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { formatBytes, formatDuration, type Recording } from '@shared/types'
import { Icon } from '../components/Icon'
import { Segmented, Select, Thumb } from '../components/controls'
import { useNav, useRecordings, useSettings } from '../state'
import { relativeDate, resLabel } from '../lib/pure'

type Filter = 'all' | 'today' | 'week' | 'uhd' | 'cam'
type Sort = 'new' | 'old' | 'long' | 'big' | 'name'

const FILTERS: Array<{ k: Filter; label: string }> = [
  { k: 'all', label: 'All' },
  { k: 'today', label: 'Today' },
  { k: 'week', label: 'This week' },
  { k: 'uhd', label: '4K' },
  { k: 'cam', label: 'With webcam' }
]

function RenameField({ value, onDone }: { value: string; onDone: (v: string | null) => void }): ReactElement {
  const [v, setV] = useState(value)
  const done = useRef(false)
  const finish = (val: string | null): void => {
    if (done.current) return
    done.current = true
    onDone(val)
  }
  return (
    <input
      className="input"
      aria-label="Recording name"
      autoFocus
      value={v}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setV(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(v)
        if (e.key === 'Escape') finish(null)
      }}
      onBlur={() => finish(v)}
      style={{ height: 30, fontWeight: 600, borderColor: 'var(--accent)' }}
    />
  )
}

export function Library(): ReactElement {
  const { recordings, loading, refresh } = useRecordings()
  const { go, renamed } = useNav()
  const { settings } = useSettings()
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<Sort>('new')
  const [view, setView] = useState<'grid' | 'list'>('grid')
  const [renaming, setRenaming] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<Recording | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const deleteTimer = useRef<number | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  // Ctrl+F focuses search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        searchRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Deletion is delayed a few seconds so it can be undone; it's flushed if you leave the screen.
  const commitDelete = (r: Recording | null): void => {
    if (deleteTimer.current) window.clearTimeout(deleteTimer.current)
    deleteTimer.current = null
    if (r)
      window.nova.library
        .trash(r.id)
        .catch(() => setDeleteError(r.title))
        .finally(refresh)
  }
  const pendingRef = useRef<Recording | null>(null)
  pendingRef.current = pendingDelete
  useEffect(() => {
    // Closing the window must not cancel a deletion that was only waiting for Undo.
    const flush = (): void => {
      commitDelete(pendingRef.current)
      pendingRef.current = null
    }
    window.addEventListener('beforeunload', flush)
    return () => {
      window.removeEventListener('beforeunload', flush)
      flush()
    }
  }, [])

  const remove = (r: Recording): void => {
    commitDelete(pendingDelete)
    setPendingDelete(r)
    deleteTimer.current = window.setTimeout(() => {
      commitDelete(r)
      setPendingDelete(null)
    }, 5000)
  }
  const undo = (): void => {
    if (deleteTimer.current) window.clearTimeout(deleteTimer.current)
    deleteTimer.current = null
    setPendingDelete(null)
  }

  const rename = async (r: Recording, title: string | null): Promise<void> => {
    setRenaming(null)
    if (title === null || !title.trim() || title.trim() === r.title) return
    const next = await window.nova.library.rename(r.id, title.trim()).catch(() => null)
    if (next) renamed(r.id, next.id)
    refresh()
  }

  const visible = recordings.filter((r) => r.id !== pendingDelete?.id)
  const items = useMemo(() => {
    const now = Date.now()
    const startOfDay = new Date(new Date().setHours(0, 0, 0, 0)).getTime()
    const f: Record<Filter, (r: Recording) => boolean> = {
      all: () => true,
      today: (r) => r.createdAt >= startOfDay,
      week: (r) => now - r.createdAt <= 7 * 86400000,
      uhd: (r) => r.height >= 2000,
      cam: (r) => r.hasWebcam
    }
    const cmp: Record<Sort, (a: Recording, b: Recording) => number> = {
      new: (a, b) => b.createdAt - a.createdAt,
      old: (a, b) => a.createdAt - b.createdAt,
      long: (a, b) => b.durationSec - a.durationSec,
      big: (a, b) => b.sizeBytes - a.sizeBytes,
      name: (a, b) => a.title.localeCompare(b.title)
    }
    const needle = q.trim().toLowerCase()
    return visible.filter(f[filter]).filter((r) => !needle || r.title.toLowerCase().includes(needle)).sort(cmp[sort])
  }, [visible, filter, sort, q])

  const total = visible.reduce((a, r) => a + r.sizeBytes, 0)

  const actions = (r: Recording, size = 30): ReactElement => (
    <>
      <button className="icon-btn t" style={{ width: size, height: size, borderRadius: 8 }} aria-label={`Rename ${r.title}`} title="Rename (F2)" onClick={() => setRenaming(r.id)}>
        <Icon name="pencil" size={14} stroke={2} />
      </button>
      <button className="icon-btn t" style={{ width: size, height: size, borderRadius: 8 }} aria-label={`Edit ${r.title}`} title="Edit" onClick={() => go({ name: 'editor', id: r.id })}>
        <Icon name="editor" size={14} stroke={2} />
      </button>
      <button className="icon-btn t" style={{ width: size, height: size, borderRadius: 8 }} aria-label={`Export ${r.title}`} title="Export" onClick={() => go({ name: 'editor', id: r.id })}>
        <Icon name="export" size={14} stroke={2} />
      </button>
      <button className="icon-btn t" style={{ width: size, height: size, borderRadius: 8 }} aria-label={`Show ${r.title} in folder`} title="Open folder" onClick={() => void window.nova.library.reveal(r.id)}>
        <Icon name="folder" size={14} stroke={2} />
      </button>
      <button className="icon-btn t" style={{ width: size, height: size, borderRadius: 8, color: 'var(--red-text)' }} aria-label={`Delete ${r.title}`} title="Delete (Del)" onClick={() => remove(r)}>
        <Icon name="trash" size={14} stroke={2} />
      </button>
    </>
  )

  /** One click anywhere on a recording opens it, except on its own buttons or while renaming. */
  const openOnClick = (e: React.MouseEvent, r: Recording): void => {
    if (renaming === r.id || (e.target as HTMLElement).closest('button, input')) return
    go({ name: 'editor', id: r.id })
  }

  const onCardKey = (e: React.KeyboardEvent, r: Recording): void => {
    if (e.target !== e.currentTarget) return
    if (e.key === 'Enter') go({ name: 'editor', id: r.id })
    if (e.key === 'F2') setRenaming(r.id)
    if (e.key === 'Delete') remove(r)
  }

  return (
    <div className="page" style={{ gap: 22 }}>
      <style>{`
        .lib-card:hover .acts, .lib-card:focus-within .acts { opacity: 1; transform: none; }
        .lib-card:hover .play, .lib-card:focus-within .play { opacity: 1; transform: scale(1); }
        .lib-card:hover .scrim2 { opacity: 1; }
        .lib-card .acts .icon-btn { background: rgba(8,15,31,.8); border: 1px solid rgba(255,255,255,.12); }
        .lib-card .acts .icon-btn:hover { background: var(--accent-btn); }
        .lib-row:hover { background: rgba(140,175,255,.05); }
      `}</style>
      <div className="page-head">
        <div>
          <h1 className="page-title">Library</h1>
          <p className="page-sub">
            {items.length === visible.length ? `${visible.length} recording${visible.length === 1 ? '' : 's'}` : `${items.length} of ${visible.length} recordings`} · {formatBytes(total)}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button className="btn t" onClick={() => void window.nova.library.openFolder()}>
            <Icon name="folder" size={16} /> Open folder
          </button>
          <button className="btn btn-primary t" onClick={() => go({ name: 'studio' })}>
            <Icon name="record" size={16} stroke={2} /> New Recording
          </button>
        </div>
      </div>

      <div className="glass" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, padding: 12 }}>
        <div className="search" style={{ flex: '1 1 260px', maxWidth: 420 }}>
          <Icon name="search" size={16} stroke={2} />
          <label htmlFor="lib-q" className="sr-only">
            Search recordings
          </label>
          <input ref={searchRef} id="lib-q" className="input" type="search" placeholder="Search recordings  (Ctrl+F)" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div role="group" aria-label="Filter" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {FILTERS.map((f) => (
            <button key={f.k} className="chip t" aria-pressed={filter === f.k} onClick={() => setFilter(f.k)}>
              {f.label}
            </button>
          ))}
        </div>
        <div style={{ flex: 1 }} />
        <Select label="Sort by" value={sort} onChange={(v) => setSort(v as Sort)} style={{ width: 190 }}>
          <option value="new">Sort: Newest first</option>
          <option value="old">Sort: Oldest first</option>
          <option value="long">Sort: Longest</option>
          <option value="big">Sort: Largest file</option>
          <option value="name">Sort: Name A–Z</option>
        </Select>
        <Segmented
          label="View"
          value={view}
          onChange={setView}
          options={[
            { value: 'grid', label: 'Grid', icon: 'library' },
            { value: 'list', label: 'List', icon: 'list' }
          ]}
        />
      </div>

      {loading ? (
        <div style={{ display: 'grid', placeItems: 'center', padding: 60 }}>
          <div className="spinner" aria-label="Loading recordings" />
        </div>
      ) : visible.length === 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, padding: '64px 24px', borderRadius: 20, border: '1px dashed rgba(140,175,255,.2)', textAlign: 'center' }}>
          <Icon name="record" size={40} stroke={1.4} style={{ color: '#6FB1FF' }} />
          <div style={{ fontSize: 16, fontWeight: 600 }}>No recordings yet</div>
          <div style={{ fontSize: 13, color: 'var(--muted)' }}>Recordings are saved to {settings.output.folder} and show up here.</div>
          <button className="btn btn-primary t" onClick={() => go({ name: 'studio' })}>
            Open the Studio
          </button>
        </div>
      ) : items.length === 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, padding: '64px 24px', borderRadius: 20, border: '1px dashed rgba(140,175,255,.2)', textAlign: 'center' }}>
          <Icon name="search" size={40} stroke={1.5} style={{ color: '#6FB1FF' }} />
          <div style={{ fontSize: 16, fontWeight: 600 }}>No recordings match</div>
          <div style={{ fontSize: 13, color: 'var(--muted)' }}>Try another title, or clear the search and filters.</div>
          <button
            className="btn t"
            onClick={() => {
              setQ('')
              setFilter('all')
            }}
          >
            Clear search &amp; filters
          </button>
        </div>
      ) : view === 'grid' ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(268px, 1fr))', gap: 20 }}>
          {items.map((r) => (
            <article
              key={r.id}
              className="lib-card glass card-hover t"
              tabIndex={0}
              aria-label={`${r.title}, ${formatDuration(r.durationSec)}, ${relativeDate(r.createdAt)}`}
              onKeyDown={(e) => onCardKey(e, r)}
              onClick={(e) => openOnClick(e, r)}
              style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '10px 10px 14px', borderRadius: 18 }}
            >
              <Thumb src={r.thumbUrl} style={{ borderRadius: 12 }}>
                <span className="scrim2 t" aria-hidden="true" style={{ position: 'absolute', inset: 0, background: 'linear-gradient(180deg, rgba(8,15,31,.55), rgba(8,15,31,.1) 45%, rgba(8,15,31,.65))', opacity: 0 }} />
                <button
                  className="play t"
                  aria-label={`Play ${r.title}`}
                  onClick={() => go({ name: 'editor', id: r.id })}
                  style={{ position: 'absolute', left: '50%', top: '50%', margin: '-26px 0 0 -26px', width: 52, height: 52, borderRadius: '50%', display: 'grid', placeItems: 'center', background: 'rgba(14,104,232,.9)', border: '1px solid rgba(255,255,255,.25)', color: '#fff', opacity: 0, transform: 'scale(.88)' }}
                >
                  <Icon name="play" size={18} />
                </button>
                <div className="acts t" style={{ position: 'absolute', top: 8, right: 8, display: 'flex', gap: 4, opacity: 0, transform: 'translateY(-4px)' }}>
                  {actions(r)}
                </div>
                <span className="badge" style={{ left: 8, bottom: 8, fontSize: 11, fontWeight: 700, color: r.height >= 2000 ? 'var(--cyan-2)' : 'var(--text-2)' }}>{resLabel(r)}</span>
                {r.edited && (
                  <span className="badge" title="Has saved edits. Open it in the Editor to export them." style={{ left: 8, top: 8, fontSize: 11, fontWeight: 700, color: 'var(--cyan-2)' }}>
                    Edited
                  </span>
                )}
                <span className="badge" style={{ right: 8, bottom: 8 }}>{formatDuration(r.durationSec)}</span>
              </Thumb>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, padding: '0 4px', minWidth: 0 }}>
                {renaming === r.id ? (
                  <RenameField value={r.title} onDone={(v) => void rename(r, v)} />
                ) : (
                  <h2 style={{ fontSize: 14, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={r.title}>
                    {r.title}
                  </h2>
                )}
                <div className="num" style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 10px', fontSize: 12, color: 'var(--muted-2)' }}>
                  <span>{relativeDate(r.createdAt)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatBytes(r.sizeBytes)}</span>
                </div>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="glass" style={{ overflowX: 'auto', padding: 0 }}>
          <table style={{ width: '100%', minWidth: 900, borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ height: 44, color: 'var(--muted)', fontSize: 12, textAlign: 'left', borderBottom: '1px solid rgba(140,175,255,.08)' }}>
                <th style={{ width: 128, padding: '0 16px' }}><span className="sr-only">Thumbnail</span></th>
                <th style={{ fontWeight: 600 }}>Title</th>
                <th style={{ fontWeight: 600, width: 170 }}>Recorded</th>
                <th style={{ fontWeight: 600, width: 90 }}>Duration</th>
                <th style={{ fontWeight: 600, width: 100 }}>Resolution</th>
                <th style={{ fontWeight: 600, width: 90 }}>Size</th>
                <th style={{ fontWeight: 600, width: 200, textAlign: 'right', paddingRight: 16 }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.id} className="lib-row t" style={{ borderBottom: '1px solid rgba(140,175,255,.06)' }} onClick={(e) => openOnClick(e, r)}>
                  <td style={{ padding: '10px 16px' }}>
                    <Thumb src={r.thumbUrl} style={{ width: 96, borderRadius: 8 }} />
                  </td>
                  <td style={{ maxWidth: 0 }}>
                    {renaming === r.id ? (
                      <RenameField value={r.title} onDone={(v) => void rename(r, v)} />
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                        <span style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.title}</span>
                        <span style={{ fontSize: 12, color: 'var(--muted-2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.id}</span>
                      </div>
                    )}
                  </td>
                  <td style={{ color: 'var(--text-2)' }}>{relativeDate(r.createdAt)}</td>
                  <td className="num" style={{ color: 'var(--text-2)' }}>{formatDuration(r.durationSec)}</td>
                  <td>
                    <span style={{ padding: '2px 8px', borderRadius: 6, background: 'rgba(140,175,255,.08)', fontSize: 12, fontWeight: 700, color: r.height >= 2000 ? 'var(--cyan-2)' : 'var(--text-2)' }}>{resLabel(r)}</span>
                    {r.edited && <span style={{ padding: '2px 8px', borderRadius: 6, background: 'rgba(56,207,255,.1)', fontSize: 12, fontWeight: 700, color: 'var(--cyan-2)' }}>Edited</span>}
                  </td>
                  <td className="num" style={{ color: 'var(--text-2)' }}>{formatBytes(r.sizeBytes)}</td>
                  <td style={{ paddingRight: 16 }}>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 2 }}>
                      <button className="icon-btn t" style={{ width: 30, height: 30, borderRadius: 8 }} aria-label={`Play ${r.title}`} onClick={() => go({ name: 'editor', id: r.id })}>
                        <Icon name="play" size={14} />
                      </button>
                      {actions(r)}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {deleteError && !pendingDelete && (
        <div className="toast" role="alert">
          <span style={{ maxWidth: 420, overflow: 'hidden', textOverflow: 'ellipsis' }}>Couldn’t delete “{deleteError}”. It may be open in another app.</span>
          <button className="btn btn-sm t" onClick={() => setDeleteError(null)}>
            OK
          </button>
        </div>
      )}
      {pendingDelete && (
        <div className="toast" role="status">
          <span style={{ maxWidth: 360, overflow: 'hidden', textOverflow: 'ellipsis' }}>“{pendingDelete.title}” will be moved to the Recycle Bin</span>
          <button className="btn btn-sm t" style={{ borderColor: 'rgba(56,207,255,.35)', color: 'var(--cyan-2)' }} onClick={undo}>
            Undo
          </button>
        </div>
      )}
    </div>
  )
}
