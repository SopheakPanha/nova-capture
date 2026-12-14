import { protocol } from 'electron'
import fs from 'fs'
import path from 'path'
import { Readable } from 'stream'
import { resolveRecording, resolveThumb } from './library'

export const SCHEME = 'nova-media'

/** Must run before the app is ready. */
export function registerSchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }
  ])
}

const TYPES: Record<string, string> = {
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.jpg': 'image/jpeg',
  '.png': 'image/png'
}

/** Parses a single "bytes=a-b" range. Exported for tests. */
export function parseRange(header: string | null, size: number): { start: number; end: number } | null {
  if (!header) return null
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m) return null
  let start: number
  let end: number
  if (m[1] === '') {
    const suffix = Number(m[2])
    if (!suffix) return null
    start = Math.max(0, size - suffix)
    end = size - 1
  } else {
    start = Number(m[1])
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1)
  }
  if (start > end || start >= size) return null
  return { start, end }
}

function stream(file: string, start?: number, end?: number): ReadableStream {
  return Readable.toWeb(fs.createReadStream(file, { start, end })) as unknown as ReadableStream
}

// Lets the Editor read pixels back from a recording (for its filmstrip) without the
// canvas being marked "tainted". Only Nova Capture's own pages ever load this scheme.
const CORS = { 'Access-Control-Allow-Origin': '*' }

/** Serves recordings and thumbnails with HTTP range support so <video> can seek. */
export function handleMediaProtocol(): void {
  protocol.handle(SCHEME, (request) => {
    const url = new URL(request.url)
    const name = decodeURIComponent(url.pathname.replace(/^\//, ''))
    const file = url.host === 'rec' ? resolveRecording(name) : url.host === 'thumb' ? resolveThumb(name) : null
    if (!file) return new Response('Not found', { status: 404 })

    const size = fs.statSync(file).size
    const type = TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream'
    const range = parseRange(request.headers.get('range'), size)
    if (range) {
      return new Response(stream(file, range.start, range.end), {
        status: 206,
        headers: {
          'Content-Type': type,
          'Content-Length': String(range.end - range.start + 1),
          'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
          'Accept-Ranges': 'bytes',
          ...CORS
        }
      })
    }
    return new Response(stream(file), {
      status: 200,
      headers: { 'Content-Type': type, 'Content-Length': String(size), 'Accept-Ranges': 'bytes', ...CORS }
    })
  })
}
