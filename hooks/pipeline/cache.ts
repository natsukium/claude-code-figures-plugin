import type { Io } from '../io'
import { sha256Hex } from '../vendor/hash.js'

// JSON.stringify keeps insertion order, so keys are sorted to make two equal
// requests hash alike however they were built.
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  )

export const cacheKey = (request: unknown): string => sha256Hex(canonical(request))

export async function cacheDir(io: Io): Promise<string> {
  const tmp = ((await io.tmpdir()) ?? '/tmp').replace(/\/$/, '')
  return `${tmp}/claude-figures`
}

// Besides the pictures, a run cut short leaves img- files behind: a JPEG not
// yet converted, or a decode not yet renamed into place.
export async function expire(io: Io, dir: string, days = 7): Promise<void> {
  const named = ['(', '-name', '*.png', '-o', '-name', 'img-*', ')']
  await io
    .run(['find', dir, '-type', 'f', ...named, '-mtime', `+${days}`, '-delete'], { stdin: '', timeoutMs: 10_000 })
    .catch(() => undefined)
}

/**
 * One promise per key, so a picture drawn again while rendering joins the first
 * render. A promise that rejects is forgotten and the next caller starts again,
 * since the engine rejects a run when the render that started it is dropped.
 */
export class Memo<T> {
  readonly #entries = new Map<string, Promise<T>>()

  get(key: string, make: () => Promise<T>): Promise<T> {
    const entry = this.#entries.get(key)
    if (entry !== undefined) return entry
    const made = make()
    this.#entries.set(key, made)
    made.catch(() => {
      if (this.#entries.get(key) === made) this.#entries.delete(key)
    })
    return made
  }
}
