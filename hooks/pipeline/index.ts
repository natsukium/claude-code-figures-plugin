import type { FoundImage } from '../../lib/detect/tool-output'
import type { Io } from '../io'
import type { Registry } from '../renderers/index'
import type { Artifact, CodeRequest, Renderer } from '../renderers/types'
import { Memo } from '../../lib/memo'
import { cacheDir, cacheKey } from './cache'
import { type Exec, MissingCommand, execWith, failure } from './exec'
import { readPngHeader, readPngSize } from './png'
import { convertToPng, rasterizeSvg, sansSerifFamily } from './raster'

/** A PNG on disk, with its size at 1x. */
export type Rendered = { path: string; width: number; height: number }
export type Outcome = Rendered | { error: string } | { skipped: true }

// Decodes stdin to "$1.<pid>" and renames it to "$1". On a failure it removes
// the part-written file and exits with the failing command's code.
const DECODE = 'base64 -d > "$1.$$" && mv "$1.$$" "$1" || { s=$?; rm -f "$1.$$"; exit $s; }'

const failed = (error: unknown): Outcome => ({ error: error instanceof Error ? error.message : String(error) })
const settle = (pending: Promise<Outcome>): Promise<Outcome> => pending.catch(failed)

class Lookup<T> {
  #held: { signal: AbortSignal; value: Promise<T> } | undefined

  // A dropped render must not look again: its calls reject at once, so it
  // would loop starting lookups that fail.
  async get(io: Io, make: () => Promise<T>): Promise<T> {
    for (;;) {
      const held = (this.#held ??= { signal: io.signal, value: make() })
      try {
        return await held.value
      } catch (error) {
        if (this.#held === held) this.#held = undefined
        if (io.signal.aborted || !held.signal.aborted) throw error
      }
    }
  }
}

export class Pipeline {
  readonly #registry: Registry
  readonly #code = new Memo<Outcome>()
  readonly #images = new Memo<Outcome>()
  #canRasterizeSvg = true
  readonly #sansSerif = new Lookup<string | undefined>()
  readonly #dir = new Lookup<string>()

  constructor(registry: Registry) {
    this.#registry = registry
  }

  // The renderers are part of the key, so changing the renderers option draws
  // a cached block again with the newly preferred one.
  code(io: Io, request: CodeRequest): Promise<Outcome> {
    const key = cacheKey({ ...request, renderers: this.#registry.chain(request.lang).map((r) => r.id) })
    return this.#shared(this.#code, key, io, (io) => this.#renderCode(io, request, key))
  }

  image(io: Io, image: FoundImage): Promise<Outcome> {
    return this.#shared(this.#images, image.base64, io, (io) => this.#materialize(io, image))
  }

  // A job's runs belong to the render that started it, and the engine aborts
  // them when it drops that render. Only such a job rejects, so the memo
  // forgets it, and a render that only joined it asks again, while any other
  // failure is kept as an error so it is not run again on every render. An
  // error outcome after the abort counts as the drop too: a renderer may turn
  // its aborted run into an error of its own.
  #shared(memo: Memo<Outcome>, key: string, io: Io, make: (io: Io) => Promise<Outcome>): Promise<Outcome> {
    let started = false
    const job = memo.get(key, async () => {
      started = true
      let outcome: Outcome
      try {
        outcome = await make(io)
      } catch (error) {
        if (io.signal.aborted) throw error
        return failed(error)
      }
      if (io.signal.aborted && 'error' in outcome) throw new Error(outcome.error)
      return outcome
    })
    if (started) return settle(job)
    return job.catch((error: unknown) => (io.signal.aborted ? failed(error) : this.#shared(memo, key, io, make)))
  }

  async #renderCode(io: Io, request: CodeRequest, key: string): Promise<Outcome> {
    const dir = await this.#cacheDir(io)
    const pathAt = (zoom: number) => `${dir}/${key}@${zoom}x.png`
    for (const zoom of new Set([Math.max(1, request.scale), 1])) {
      if (await io.exists(pathAt(zoom))) return this.#rendered(io, pathAt(zoom), zoom)
    }

    // A missing renderer hands the block to the next, and so does a failing
    // one, since mmdc runs mermaid.js itself and accepts what mmdr rejects.
    // The error shown is the first, from the renderer preferred. With none
    // installed the block stays code, as it reads well enough as text.
    const exec = execWith(io)
    let firstError: { error: string } | undefined
    for (const renderer of this.#registry.chain(request.lang)) {
      try {
        const outcome = await this.#tryRenderer(io, exec, renderer, request, dir, pathAt)
        if (!('error' in outcome)) return outcome
        firstError ??= outcome
      } catch (error) {
        if (!(error instanceof MissingCommand)) throw error
      }
    }
    return firstError ?? { skipped: true }
  }

  async #tryRenderer(
    io: Io,
    exec: Exec,
    renderer: Renderer,
    request: CodeRequest,
    dir: string,
    pathAt: (zoom: number) => string,
  ): Promise<Outcome> {
    const ctx = { io, exec, dir, outPath: pathAt, canRasterizeSvg: this.#canRasterizeSvg }
    const artifact: Artifact | { error: string } = await renderer.render(request, ctx)
    if ('error' in artifact) return artifact
    if (artifact.kind === 'png') return this.#rendered(io, artifact.path, artifact.zoom)

    const zoom = Math.max(1, request.scale)
    try {
      const family = await this.#sansSerifFamily(io, exec)
      const failed = await rasterizeSvg(exec, artifact.svg, pathAt(zoom), zoom, family)
      return failed ?? this.#rendered(io, pathAt(zoom), zoom)
    } catch (error) {
      if (!(error instanceof MissingCommand) || !ctx.canRasterizeSvg) throw error
      // The renderer may have a way without resvg (mmdr writes PNG itself).
      this.#canRasterizeSvg = false
      return this.#tryRenderer(io, exec, renderer, request, dir, pathAt)
    }
  }

  // The family is optional, so a lookup that fails in a live render, as
  // fc-match does when building fontconfig's cache takes past its timeout,
  // leaves this diagram in resvg's own family. The next render looks again
  // rather than keep the failure: resvg's own family is Arial, which most
  // Linux systems lack, so their diagrams would lose their text. The cost is
  // that, while fc-match keeps timing out, each diagram not yet cached waits
  // out the timeout again before it is drawn.
  async #sansSerifFamily(io: Io, exec: Exec): Promise<string | undefined> {
    try {
      return await this.#sansSerif.get(io, () => sansSerifFamily(exec))
    } catch (error) {
      if (io.signal.aborted) throw error
      return undefined
    }
  }

  // resvg, mmdr and base64 -d do not create the directory they write to;
  // io.write does.
  #cacheDir(io: Io): Promise<string> {
    return this.#dir.get(io, async () => {
      const dir = await cacheDir(io)
      await io.write(`${dir}/.keep`, '')
      return dir
    })
  }

  async #rendered(io: Io, path: string, zoom: number): Promise<Rendered> {
    const size = await readPngSize(io, path)
    return { path, width: size.width / zoom, height: size.height / zoom }
  }

  // io.write takes text only, so the picture's bytes reach disk through
  // base64 -d. Each file is written under a name of its own and then renamed,
  // so a run cut short never leaves a part-written file where exists() looks.
  async #materialize(io: Io, image: FoundImage): Promise<Outcome> {
    const exec = execWith(io)
    const dir = await this.#cacheDir(io)
    const key = cacheKey(image.base64)
    const path = `${dir}/img-${key}.png`
    if (!(await io.exists(path))) {
      const isPng = image.mime === 'image/png'
      const raw = isPng ? path : `${dir}/img-${key}.${image.mime.slice('image/'.length)}`
      const decoded = await exec(['sh', '-c', DECODE, 'sh', raw], image.base64)
      if (decoded.exitCode !== 0) return failure('base64', decoded)
      if (!isPng) {
        const part = `${raw}.${Math.random().toString(36).slice(2)}.png`
        let failed = await convertToPng(exec, raw, part)
        if (!failed) {
          const moved = await exec(['mv', part, path])
          if (moved.exitCode !== 0) failed = failure('mv', moved)
        }
        await exec(['rm', '-f', raw, part]).catch(() => undefined)
        if (failed) return failed
      }
    }
    return { path, ...(await readPngHeader(exec, path)) }
  }
}
