import fc from 'fast-check'
import { expect, test } from 'vitest'

import type { FoundImage } from '../lib/detect/tool-output'
import type { Io, RunResult } from '../hooks/io'
import { type Outcome, Pipeline } from '../hooks/pipeline/index'
import { createRegistry } from '../hooks/renderers/index'
import type { CodeRequest, Renderer } from '../hooks/renderers/types'

const PNG_1600x400 = 'iVBORw0KGgoAAAANSUhEUgAABkAAAAGQCAYAAAAAAAAA'

const IMAGES = {
  decodes: { base64: PNG_1600x400, mime: 'image/png' },
  'times out': { base64: `${PNG_1600x400}AAAA`, mime: 'image/png' },
} satisfies Record<string, FoundImage>

// What the one renderer of the `fake` lang does with a block is named by the
// block's source.
const BLOCKS = ['drawn', 'drawn unless aborted', 'rejected', 'uninstalled'] as const

type Target = { kind: 'code'; source: (typeof BLOCKS)[number] } | { kind: 'image'; name: keyof typeof IMAGES }

const TARGETS: Target[] = [
  ...BLOCKS.map((source) => ({ kind: 'code' as const, source })),
  ...(Object.keys(IMAGES) as (keyof typeof IMAGES)[]).map((name) => ({ kind: 'image' as const, name })),
]
const nameOf = (target: Target) => (target.kind === 'code' ? target.source : target.name)

const expected = (target: Target, afterResvgWentMissing: boolean): unknown => {
  switch (nameOf(target)) {
    case 'drawn':
    case 'drawn unless aborted':
      // SVG rasterized by resvg at 2x, or the renderer's own PNG at 1x once
      // a run has found resvg missing.
      return afterResvgWentMissing
        ? expect.toSatisfy((o: Outcome) => 'width' in o && [800, 1600].includes(o.width))
        : expect.objectContaining({ width: 800, height: 200 })
    case 'rejected':
      return { error: 'parse error' }
    case 'uninstalled':
      return { skipped: true }
    case 'decodes':
      return expect.objectContaining({ width: 1600, height: 400 })
    case 'times out':
      return { error: 'timed out' }
  }
}

const isDecode = (argv: string[]) => argv[0] === 'sh' && argv[2]?.includes('base64 -d') === true

type Run = { argv: string[]; stdin: string; exit(): void }
type Render = {
  target: Target
  controller: AbortController
  outcome?: Outcome
  /** Whether a run had found resvg missing by the time the outcome arrived. */
  afterResvgWentMissing?: boolean
  /** Dropped before its outcome arrived; one dropped after it is held to the outcome. */
  cut?: boolean
}

/**
 * A session of renders against one Pipeline. Every process run stays pending
 * until a command lets it exit, and dropping a render aborts its signal and
 * rejects its pending runs, as the engine does.
 */
class Session {
  readonly pending: Run[] = []
  readonly renders: Render[] = []
  /** The renders whose own Io reached the renderer or the decode, by target. */
  readonly jobs = new Map<string, Set<AbortSignal>>()
  /** Attempts a render made more than once for one block; the retry without resvg is a different attempt. */
  readonly repeated: string[] = []
  readonly #attempts = new Map<AbortSignal, Set<string>>()
  resvgRemoved = false
  fcMatchTimesOut = false
  resvgWentMissing = false
  readonly #pipeline: Pipeline

  constructor() {
    const renderer: Renderer = {
      id: 'a',
      langs: ['fake'],
      render: async (request, ctx) => {
        this.#started(request.source, ctx.io.signal, `rasterize ${ctx.canRasterizeSvg}`)
        const drawn = ctx.canRasterizeSvg
          ? { kind: 'svg' as const, svg: '<svg/>' }
          : { kind: 'png' as const, path: ctx.outPath(1), zoom: 1 }
        switch (request.source as (typeof BLOCKS)[number]) {
          case 'drawn':
            await ctx.exec(['a'])
            return drawn
          case 'drawn unless aborted':
            try {
              await ctx.exec(['a'])
            } catch (error) {
              return { error: String(error) }
            }
            return drawn
          case 'rejected':
            await ctx.exec(['a'])
            return { error: 'parse error' }
          case 'uninstalled':
            await ctx.exec(['uninstalled'])
            return { error: 'unreachable' }
        }
      },
    }
    this.#pipeline = new Pipeline(createRegistry([], [renderer]))
  }

  #started(name: string, signal: AbortSignal, attempt = '') {
    const attempts = this.#attempts.get(signal) ?? new Set()
    if (attempts.has(`${name} ${attempt}`)) this.repeated.push(`${name} ${attempt}`)
    attempts.add(`${name} ${attempt}`)
    this.#attempts.set(signal, attempts)
    const jobs = this.jobs.get(name) ?? new Set()
    jobs.add(signal)
    this.jobs.set(name, jobs)
  }

  start(target: Target): Render {
    const render: Render = { target, controller: new AbortController() }
    this.renders.push(render)
    const io = this.#io(render.controller.signal)
    const outcome =
      target.kind === 'code'
        ? this.#pipeline.code(io, {
            lang: 'fake',
            source: target.source,
            theme: 'dark',
            background: 'transparent',
            scale: 2,
            cellWidthPx: 8,
          } satisfies CodeRequest)
        : this.#pipeline.image(io, IMAGES[target.name])
    void outcome.then((o) => {
      render.outcome = o
      render.afterResvgWentMissing = this.resvgWentMissing
    })
    return render
  }

  drop(render: Render) {
    if (render.controller.signal.aborted) return
    render.cut = render.outcome === undefined
    render.controller.abort()
  }

  #io(signal: AbortSignal): Io {
    const ok = (stdout = ''): RunResult => ({
      exitCode: 0,
      stdout,
      stderr: '',
      isStdoutTruncated: false,
      isStderrTruncated: false,
    })
    return {
      run: (argv, { stdin }) =>
        new Promise((resolve, reject) => {
          const aborted = () => reject(new Error(`$.process.run(${argv[0]}) aborted`))
          if (signal.aborted) return aborted()
          if (argv[0] === 'uninstalled' || (argv[0] === 'resvg' && this.resvgRemoved)) {
            if (argv[0] === 'resvg') this.resvgWentMissing = true
            return reject(new Error(`spawn ${argv[0]} ENOENT`))
          }
          if (isDecode(argv)) this.#started(stdin === IMAGES['times out'].base64 ? 'times out' : 'decodes', signal)
          const run: Run = {
            argv,
            stdin,
            exit: () => {
              forget()
              if (isDecode(argv) && stdin === IMAGES['times out'].base64) return reject(new Error('timed out'))
              if (argv[0] === 'fc-match' && this.fcMatchTimesOut) return reject(new Error('timed out'))
              resolve(ok(argv[0] === 'sh' ? PNG_1600x400 : argv[0] === 'fc-match' ? 'DejaVu Sans' : ''))
            },
          }
          const forget = () => {
            const at = this.pending.indexOf(run)
            if (at !== -1) this.pending.splice(at, 1)
          }
          signal.addEventListener('abort', () => (forget(), aborted()), { once: true })
          this.pending.push(run)
        }),
      exists: async () => false,
      readText: async () => '',
      readBase64: async () => PNG_1600x400,
      // The engine may reject any $ call of a dropped dispatch, not only its runs.
      write: async () => {
        if (signal.aborted) throw new Error('$.fs.write aborted')
      },
      tmpdir: async () => {
        if (signal.aborted) throw new Error('$.env.get aborted')
        return '/tmp'
      },
      hasBuiltinThumbnails: async () => false,
      cellPixels: async () => undefined,
      terminalReadsFiles: async () => true,
      fileSize: async () => undefined,
      colorfgbg: async () => undefined,
      claudeTheme: async () => 'dark',
      messages: async () => [],
      toast: () => undefined,
      pluginRoot: '/plugin',
      signal,
    }
  }

  async exitAll() {
    for (let round = 0; round < 1000; round++) {
      await settled()
      if (this.pending.length > 0) this.pending[0]!.exit()
      else if (this.renders.every((r) => r.outcome !== undefined)) return
    }
    throw new Error('the renders never settled')
  }
}

const settled = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

type Command = fc.AsyncCommand<Session, Session>
const command = (label: string, run: (s: Session) => void): Command => ({
  check: () => true,
  run: async (s) => (run(s), await settled()),
  toString: () => label,
})

const commands = [
  fc.constantFrom(...TARGETS).map((t) => command(`start(${nameOf(t)})`, (s) => void s.start(t))),
  fc.nat().map((i) =>
    command(`drop(${i})`, (s) => {
      if (s.renders.length > 0) s.drop(s.renders[i % s.renders.length]!)
    }),
  ),
  fc.tuple(fc.constantFrom(...TARGETS), fc.nat({ max: 10 })).map(([t, ticks]): Command => ({
    check: () => true,
    run: async (s) => {
      const render = s.start(t)
      for (let i = 0; i < ticks; i++) await Promise.resolve()
      s.drop(render)
      await settled()
    },
    toString: () => `start(${nameOf(t)}) and drop it after ${ticks} ticks`,
  })),
  fc.nat().map((i) =>
    command(`exit(${i})`, (s) => {
      if (s.pending.length > 0) s.pending[i % s.pending.length]!.exit()
    }),
  ),
  fc.constant(command('remove resvg', (s) => void (s.resvgRemoved = true))),
  fc.constant(command('fc-match times out', (s) => void (s.fcMatchTimesOut = true))),
]

test("however renders start, get dropped, and see their processes exit, every render not dropped and every later one gets its block's outcome, and no block is rendered more than once per drop", async () => {
  await fc.assert(
    fc.asyncProperty(fc.commands(commands, { maxCommands: 40, size: '+1' }), async (cmds) => {
      const session = new Session()
      await fc.asyncModelRun(() => ({ model: session, real: session }), cmds)
      await session.exitAll()

      for (const render of session.renders) {
        if (!render.cut) {
          expect(render.outcome, nameOf(render.target)).toEqual(
            expected(render.target, render.afterResvgWentMissing ?? false),
          )
        }
      }

      const later = TARGETS.map((target) => session.start(target))
      await session.exitAll()
      for (const render of later) {
        expect(render.outcome, `later ${nameOf(render.target)}`).toEqual(
          expected(render.target, render.afterResvgWentMissing ?? false),
        )
      }

      for (const target of TARGETS) {
        const name = nameOf(target)
        const cut = session.renders.filter((r) => nameOf(r.target) === name && r.cut)
        expect(session.jobs.get(name)?.size ?? 0, `jobs of ${name}`).toBeLessThanOrEqual(1 + cut.length)
      }
      expect(session.repeated).toEqual([])
    }),
  )
})
