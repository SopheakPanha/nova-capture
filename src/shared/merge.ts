function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** Recursively merges `patch` into `base`, returning a new object. Arrays and null replace. */
export function deepMerge<T>(base: T, patch: unknown): T {
  if (!isPlainObject(base) || !isPlainObject(patch)) return patch === undefined ? base : (patch as T)
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) }
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue
    const cur = out[k]
    out[k] = isPlainObject(cur) && isPlainObject(v) ? deepMerge(cur, v) : v
  }
  return out as T
}

/** Keeps only keys that exist in `defaults` (with matching types), filling gaps from it. */
export function sanitize(defaults: unknown, value: unknown): unknown {
  if (!isPlainObject(defaults)) {
    if (defaults === null) return value
    if (typeof defaults !== typeof value) return defaults
    return value
  }
  if (!isPlainObject(value)) return defaults
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(defaults)) out[k] = k in value ? sanitize(defaults[k], value[k]) : defaults[k]
  return out
}
