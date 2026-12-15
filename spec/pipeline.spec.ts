import fc from 'fast-check'
import { expect, test } from 'vitest'

import type { Io, RunResult } from '../hooks/io'
import { Pipeline } from '../hooks/pipeline/index'
import { type Registry, createRegistry } from '../hooks/renderers/index'
import type { CodeRequest, Renderer } from '../hooks/renderers/types'

const PNG_1600x400 = 'iVBORw0KGgoAAAANSUhEUgAABkAAAAGQCAYAAAAAAAAA'
const ok = (stdout = ''): RunResult => ({
  exitCode: 0,
  stdout,
  stderr: '',
  isStdoutTruncated: false,
  isStderrTruncated: false,
})

const fakeIo = (missing: string[] = [], stdout: Record<string, string> = {}) => {
  const runs: string[][] = []
  const io: Io = {
    run: async (argv) => {
      runs.push(argv)
      if (missing.includes(argv[0]!)) throw new Error(`spawn ${argv[0]} ENOENT`)
      return ok(stdout[argv[0]!])
    },
    exists: async () => false,
    readText: async () => '',
    readBase64: async () => PNG_1600x400,
    write: async () => undefined,
    tmpdir: async () => '/tmp',
    colorfgbg: async () => undefined,
    claudeTheme: async () => 'dark',
    messages: async () => [],
    toast: () => undefined,
    pluginRoot: '/plugin',
    signal: new AbortController().signal,
  }
  return { io, runs }
}

const request: CodeRequest = {
  lang: 'fake',
  source: 'x',
  theme: 'dark',
  background: 'transparent',
  scale: 2,
  cellWidthPx: 8,
}

const fake = (id: string, render: Renderer['render']): Renderer => ({ id, langs: ['fake'], render })
const registryOf = (...renderers: Renderer[]): Registry => createRegistry([], renderers)

test('an SVG artifact is rasterized by resvg at the scale and measured at 1x', async () => {
  const { io, runs } = fakeIo()
  const pipeline = new Pipeline(registryOf(fake('a', async () => ({ kind: 'svg', svg: '<svg/>' }))))

  const outcome = await pipeline.code(io, request)

  expect(outcome).toMatchObject({
    path: expect.stringMatching(/^\/tmp\/claude-figures\/[0-9a-f]{64}@2x\.png$/),
    width: 800,
    height: 200,
  })
  expect(runs.find((argv) => argv[0] === 'resvg')).toEqual(['resvg', '--zoom', '2', '-', expect.any(String)])
})

test("resvg draws sans-serif text in fontconfig's sans-serif family", async () => {
  const { io, runs } = fakeIo([], { 'fc-match': 'DejaVu Sans' })
  const pipeline = new Pipeline(registryOf(fake('a', async () => ({ kind: 'svg', svg: '<svg/>' }))))

  await pipeline.code(io, request)

  expect(runs.find((argv) => argv[0] === 'resvg')).toEqual(
    expect.arrayContaining(['--sans-serif-family', 'DejaVu Sans']),
  )
})

test('without fc-match, resvg keeps its own sans-serif family', async () => {
  const { io, runs } = fakeIo(['fc-match'])
  const pipeline = new Pipeline(registryOf(fake('a', async () => ({ kind: 'svg', svg: '<svg/>' }))))

  expect(await pipeline.code(io, request)).toMatchObject({ width: 800 })
  expect(runs.find((argv) => argv[0] === 'resvg')).not.toContain('--sans-serif-family')
})

test('fontconfig is asked once for all renders', async () => {
  const { io, runs } = fakeIo([], { 'fc-match': 'DejaVu Sans' })
  const pipeline = new Pipeline(registryOf(fake('a', async () => ({ kind: 'svg', svg: '<svg/>' }))))

  await pipeline.code(io, request)
  await pipeline.code(io, { ...request, source: 'y' })

  expect(runs.filter((argv) => argv[0] === 'fc-match')).toHaveLength(1)
})

test('when every renderer of a lang is missing, the block is skipped', async () => {
  const { io } = fakeIo(['a', 'b'])
  const missingCommand = (id: string) => fake(id, async (_, ctx) => (await ctx.exec([id]), { error: 'unreachable' }))
  const pipeline = new Pipeline(registryOf(missingCommand('a'), missingCommand('b')))

  expect(await pipeline.code(io, request)).toEqual({ skipped: true })
})

test('a failing renderer hands over to the next, and the first error is kept when all fail', async () => {
  const { io } = fakeIo()
  const pipeline = new Pipeline(
    registryOf(
      fake('a', async () => ({ error: 'first' })),
      fake('b', async () => ({ error: 'second' })),
    ),
  )

  expect(await pipeline.code(io, request)).toEqual({ error: 'first' })
})

test('without resvg, a renderer is asked again with canRasterizeSvg off', async () => {
  const { io } = fakeIo(['resvg'])
  const seen: boolean[] = []
  const pipeline = new Pipeline(
    registryOf(
      fake('a', async (_, ctx) => {
        seen.push(ctx.canRasterizeSvg)
        return ctx.canRasterizeSvg ? { kind: 'svg', svg: '<svg/>' } : { kind: 'png', path: ctx.outPath(1), zoom: 1 }
      }),
    ),
  )

  expect(await pipeline.code(io, request)).toMatchObject({ path: expect.stringMatching(/@1x\.png$/), width: 1600 })
  expect(seen).toEqual([true, false])
})

test('the same request renders once', async () => {
  const { io } = fakeIo()
  let renders = 0
  const pipeline = new Pipeline(registryOf(fake('a', async () => (renders++, { kind: 'svg', svg: '<svg/>' }))))

  await Promise.all([pipeline.code(io, request), pipeline.code(io, { ...request })])

  expect(renders).toBe(1)
})

test('the same block under another renderer order is cached apart', async () => {
  const svg = async () => ({ kind: 'svg' as const, svg: '<svg/>' })
  const [a, b] = [fake('a', svg), fake('b', svg)]
  const { io } = fakeIo()
  const path = async (order: string[]) => {
    const outcome = await new Pipeline(createRegistry(order, [a, b])).code(io, request)
    return 'path' in outcome ? outcome.path : undefined
  }

  expect(await path(['a', 'b'])).not.toBe(await path(['b', 'a']))
  expect(await path(['a', 'b'])).toBe(await path(['a', 'b']))
})

const IMAGE = { base64: PNG_1600x400, mime: 'image/png' }

/**
 * Renders of one image whose process runs wait until `finish()`. `drop(render)`
 * does what the engine does to a superseded render: it aborts the render's
 * signal, then rejects the runs the render still has in flight.
 */
const renders = (fail?: (argv: string[]) => Error | undefined) => {
  const { io: base, runs } = fakeIo([], { sh: PNG_1600x400 })
  let finish!: () => void
  const finished = new Promise<void>((resolve) => (finish = resolve))
  const render = () => {
    const controller = new AbortController()
    const io: Io = {
      ...base,
      signal: controller.signal,
      run: (argv, init) =>
        new Promise((resolve, reject) => {
          const aborted = () => reject(new Error(`$.process.run(${argv[0]}) aborted`))
          if (controller.signal.aborted) return aborted()
          controller.signal.addEventListener('abort', aborted)
          void finished.then(async () => {
            const error = fail?.(argv)
            if (error === undefined) return resolve(await base.run(argv, init))
            runs.push(argv)
            reject(error)
          })
        }),
    }
    return { io, drop: () => controller.abort() }
  }
  return { render, finish, runs }
}

const settled = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve()
}

test('an image whose render was dropped is drawn by the next render, not kept as an error', async () => {
  const { render, finish } = renders()
  const pipeline = new Pipeline(registryOf())
  const first = render()

  const dropped = pipeline.image(first.io, IMAGE)
  first.drop()
  expect(await dropped).toEqual({ error: '$.process.run(sh) aborted' })

  finish()
  expect(await pipeline.image(render().io, IMAGE)).toMatchObject({ width: 1600, height: 400 })
})

test('a render that joined the job of a dropped render draws the image itself', async () => {
  const { render, finish } = renders()
  const pipeline = new Pipeline(registryOf())
  const [first, second] = [render(), render()]

  const dropped = pipeline.image(first.io, IMAGE)
  const joined = pipeline.image(second.io, IMAGE)
  first.drop()
  await settled()
  finish()

  expect(await dropped).toEqual({ error: '$.process.run(sh) aborted' })
  expect(await joined).toMatchObject({ width: 1600, height: 400 })
})

test('a render still alive draws the image after the two renders before it are dropped in turn', async () => {
  const { render, finish } = renders()
  const pipeline = new Pipeline(registryOf())
  const [first, second, third] = [render(), render(), render()]

  const outcomes = [first, second, third].map((r) => pipeline.image(r.io, IMAGE))
  first.drop()
  await settled()
  second.drop()
  await settled()
  finish()

  expect(await outcomes[2]).toMatchObject({ width: 1600, height: 400 })
})

test('an image whose decode timed out is not decoded again, by a render that joined it or a later one', async () => {
  const { render, finish, runs } = renders((argv) => (argv[0] === 'sh' ? new Error('timed out') : undefined))
  const pipeline = new Pipeline(registryOf())

  const started = pipeline.image(render().io, IMAGE)
  const joined = pipeline.image(render().io, IMAGE)
  finish()

  expect(await started).toEqual({ error: 'timed out' })
  expect(await joined).toEqual({ error: 'timed out' })
  expect(await pipeline.image(render().io, IMAGE)).toEqual({ error: 'timed out' })
  expect(runs.filter((argv) => argv[0] === 'sh')).toHaveLength(1)
})

const isDecode = (argv: string[]) => argv[0] === 'sh' && argv[2]?.includes('base64 -d') === true

test('however renders of one image interleave and get dropped, each render still alive gets the image or its real failure', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.scheduler(),
      fc.array(fc.boolean(), { minLength: 1, maxLength: 5 }),
      fc.boolean(),
      async (s, drops, timesOut) => {
        const { io: base } = fakeIo([], { sh: PNG_1600x400 })
        const decodes = { started: 0, failed: 0 }
        const render = () => {
          const controller = new AbortController()
          const io: Io = {
            ...base,
            signal: controller.signal,
            run: (argv, init) =>
              new Promise((resolve, reject) => {
                const aborted = () => reject(new Error(`$.process.run(${argv[0]}) aborted`))
                if (controller.signal.aborted) return aborted()
                controller.signal.addEventListener('abort', aborted)
                if (isDecode(argv)) decodes.started++
                void s.schedule(Promise.resolve(), `${argv[0]} exits`).then(async () => {
                  if (controller.signal.aborted) return
                  if (timesOut && isDecode(argv)) {
                    decodes.failed++
                    return reject(new Error('timed out'))
                  }
                  resolve(await base.run(argv, init))
                })
              }),
          }
          return { io, drop: () => controller.abort() }
        }
        const expected = timesOut ? { error: 'timed out' } : { width: 1600, height: 400 }
        const pipeline = new Pipeline(registryOf())

        const outcomes = drops.map(async (dropped, i) => {
          const { io, drop } = render()
          if (dropped) void s.schedule(Promise.resolve(), `drop ${i}`).then(drop)
          await s.schedule(Promise.resolve(), `start ${i}`)
          const outcome = await pipeline.image(io, IMAGE)
          return { outcome, alive: !io.signal.aborted }
        })
        for (const { outcome, alive } of await s.waitFor(Promise.all(outcomes))) {
          if (alive) expect(outcome).toMatchObject(expected)
        }
        expect(decodes.started).toBeLessThanOrEqual(1 + drops.filter(Boolean).length)
        expect(decodes.failed).toBeLessThanOrEqual(1)
        const kept = decodes.failed > 0 ? { error: 'timed out' } : { width: 1600, height: 400 }
        expect(await pipeline.image(fakeIo([], { sh: PNG_1600x400 }).io, IMAGE)).toMatchObject(kept)
      },
    ),
  )
})

const svgVia = (command: string) =>
  fake('a', async (_, ctx) => (await ctx.exec([command]), { kind: 'svg', svg: '<svg/>' }))

test('a diagram whose render was dropped is drawn by the next render, not kept as an error', async () => {
  const { render, finish } = renders()
  const pipeline = new Pipeline(registryOf(svgVia('a')))
  const first = render()

  const dropped = pipeline.code(first.io, request)
  first.drop()
  expect(await dropped).toEqual({ error: '$.process.run(a) aborted' })

  finish()
  expect(await pipeline.code(render().io, request)).toMatchObject({ width: 800, height: 200 })
})

test('a render that joined the diagram job of a dropped render draws the diagram itself', async () => {
  const { render, finish } = renders()
  const pipeline = new Pipeline(registryOf(svgVia('a')))
  const [first, second] = [render(), render()]

  void pipeline.code(first.io, request)
  const joined = pipeline.code(second.io, request)
  first.drop()
  await settled()
  finish()

  expect(await joined).toMatchObject({ width: 800, height: 200 })
})

test('a renderer that turns its aborted run into an error of its own does not keep the diagram as an error', async () => {
  const { render, finish } = renders()
  const swallowing = fake('a', async (_, ctx) => {
    try {
      await ctx.exec(['a'])
    } catch (error) {
      return { error: String(error) }
    }
    return { kind: 'svg', svg: '<svg/>' }
  })
  const pipeline = new Pipeline(registryOf(swallowing))
  const first = render()

  const dropped = pipeline.code(first.io, request)
  first.drop()
  await dropped

  finish()
  expect(await pipeline.code(render().io, request)).toMatchObject({ width: 800, height: 200 })
})

test('a diagram whose renderer failed is not rendered again by a later render', async () => {
  const { io } = fakeIo()
  let calls = 0
  const pipeline = new Pipeline(registryOf(fake('a', async () => (calls++, { error: 'parse error' }))))

  expect(await pipeline.code(io, request)).toEqual({ error: 'parse error' })
  expect(await pipeline.code(io, request)).toEqual({ error: 'parse error' })
  expect(calls).toBe(1)
})

test('without resvg, diagrams rendered together are all drawn by the renderer itself', async () => {
  const { io } = fakeIo(['resvg'])
  const pipeline = new Pipeline(
    registryOf(
      fake('a', async (_, ctx) =>
        ctx.canRasterizeSvg ? { kind: 'svg', svg: '<svg/>' } : { kind: 'png', path: ctx.outPath(1), zoom: 1 },
      ),
    ),
  )

  const outcomes = await Promise.all([pipeline.code(io, request), pipeline.code(io, { ...request, source: 'y' })])

  expect(outcomes).toEqual([
    expect.objectContaining({ width: 1600, height: 400 }),
    expect.objectContaining({ width: 1600, height: 400 }),
  ])
})

test('a diagram drawn after the render that looked up the font family was dropped is still drawn', async () => {
  const { io: base } = fakeIo([], { 'fc-match': 'DejaVu Sans' })
  const controller = new AbortController()
  const first: Io = {
    ...base,
    signal: controller.signal,
    run: (argv, init) =>
      argv[0] === 'fc-match'
        ? new Promise((_, reject) =>
            controller.signal.addEventListener('abort', () => reject(new Error('$.process.run(fc-match) aborted'))),
          )
        : base.run(argv, init),
  }
  const pipeline = new Pipeline(registryOf(fake('a', async () => ({ kind: 'svg', svg: '<svg/>' }))))

  const dropped = pipeline.code(first, request)
  await settled()
  controller.abort()
  await dropped

  expect(await pipeline.code(base, { ...request, source: 'y' })).toMatchObject({ width: 800, height: 200 })
})
