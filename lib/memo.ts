/**
 * One promise per key, so a picture drawn again while rendering joins the first
 * render. A promise that rejects is forgotten and the next caller starts again.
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
