import { expect, test } from 'vitest'

import type { Io, RunResult } from '../hooks/io'
import { cacheKey } from '../hooks/pipeline/cache'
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

type World = {
  /** Commands not on PATH. */
  missing?: string[]
  stdout?: Record<string, string>
  /** Commands that exit with this code and stderr. */
  fails?: Record<string, [number, string]>
  exists?: (path: string) => boolean
  /** Commands whose run rejects with this error, as one that times out does. */
  throws?: Record<string, string>
}

const fakeIo = (missing: string[] = [], stdout: Record<string, string> = {}, world: World = {}) => {
  const runs: string[][] = []
  const stdins: string[] = []
  const writes: string[] = []
  const io: Io = {
    run: async (argv, init) => {
      runs.push(argv)
      stdins.push(init.stdin)
      if (missing.includes(argv[0]!) || world.missing?.includes(argv[0]!)) throw new Error(`spawn ${argv[0]} ENOENT`)
      const thrown = world.throws?.[argv[0]!]
      if (thrown) throw new Error(thrown)
      const fail = world.fails?.[argv[0]!]
      if (fail) return { ...ok(), exitCode: fail[0], stderr: fail[1] }
      return ok(stdout[argv[0]!] ?? world.stdout?.[argv[0]!])
    },
    exists: async (path) => world.exists?.(path) ?? false,
    readText: async () => '',
    readBase64: async () => PNG_1600x400,
    write: async (path) => void writes.push(path),
    tmpdir: async () => '/tmp',
    hasBuiltinThumbnails: async () => false,
    cellPixels: async () => undefined,
    terminalReadsFiles: async () => true,
    fileSize: async () => undefined,
    colorfgbg: async () => undefined,
    claudeTheme: async () => 'dark',
    messages: async () => [],
    toast: () => undefined,
    pluginRoot: '/plugin',
    signal: new AbortController().signal,
  }
  return { io, runs, stdins, writes }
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

const DIR = '/tmp/claude-figures'
const imagePath = (base64: string) => `${DIR}/img-${cacheKey(base64)}.png`
const header = (path: string) => ['sh', '-c', 'head -c 24 "$1" | base64', 'sh', path]
const decode = (path: string) => ['sh', '-c', expect.stringContaining('base64 -d'), 'sh', path]

test("an image is decoded into the cache under a name from its bytes, and its size read from the file's header", async () => {
  const { io, runs, stdins, writes } = fakeIo([], { sh: PNG_1600x400 })

  expect(await new Pipeline(registryOf()).image(io, IMAGE)).toEqual({
    path: imagePath(PNG_1600x400),
    width: 1600,
    height: 400,
  })
  expect(runs).toEqual([decode(imagePath(PNG_1600x400)), header(imagePath(PNG_1600x400))])
  expect(stdins).toEqual([PNG_1600x400, ''])
  expect(writes).toEqual([`${DIR}/.keep`])
})

test('an image already in the cache is not decoded again', async () => {
  const { io, runs } = fakeIo([], { sh: PNG_1600x400 }, { exists: () => true })

  expect(await new Pipeline(registryOf()).image(io, IMAGE)).toMatchObject({ width: 1600 })
  expect(runs).toEqual([header(imagePath(PNG_1600x400))])
})

const JPEG = { base64: PNG_1600x400, mime: 'image/jpeg' }

test('a JPEG is decoded under its own extension, converted beside it, and moved into place, leaving no part behind', async () => {
  const { io, runs } = fakeIo([], { sh: PNG_1600x400 })
  const path = imagePath(JPEG.base64)
  const raw = path.replace(/\.png$/, '.jpeg')
  const part = expect.stringMatching(new RegExp(`^${raw}\\.[0-9a-z]+\\.png$`))

  expect(await new Pipeline(registryOf()).image(io, JPEG)).toEqual({ path, width: 1600, height: 400 })
  expect(runs).toEqual([decode(raw), ['magick', raw, part], ['mv', part, path], ['rm', '-f', raw, part], header(path)])
  expect(runs[1]![2]).toBe(runs[2]![1])
})

test('a JPEG with neither magick nor sips on PATH is an error saying so, and its parts are removed', async () => {
  const { io, runs } = fakeIo(['magick', 'sips'], { sh: PNG_1600x400 })

  expect(await new Pipeline(registryOf()).image(io, JPEG)).toEqual({
    error: 'converting to PNG needs magick or sips on PATH',
  })
  expect(runs.at(-1)?.slice(0, 2)).toEqual(['rm', '-f'])
})

test("a conversion, move, or decode that fails shows the command's stderr, or its exit code when stderr is empty", async () => {
  const outcome = (fails: World['fails']) =>
    new Pipeline(registryOf()).image(fakeIo([], { sh: PNG_1600x400 }, { fails }).io, JPEG)

  expect(await outcome({ magick: [1, 'bad jpeg\n'] })).toEqual({ error: 'bad jpeg' })
  expect(await outcome({ magick: [2, ' '] })).toEqual({ error: 'magick exited 2' })
  expect(await outcome({ mv: [1, 'no space left'] })).toEqual({ error: 'no space left' })
  expect(await outcome({ mv: [1, ''] })).toEqual({ error: 'mv exited 1' })
  expect(await outcome({ sh: [1, ''] })).toEqual({ error: 'base64 exited 1' })
})

test('a resvg that fails shows its stderr, or its exit code, in place of the diagram', async () => {
  const outcome = (stderr: string) =>
    new Pipeline(registryOf(fake('a', async () => ({ kind: 'svg', svg: '<svg/>' })))).code(
      fakeIo([], {}, { fails: { resvg: [1, stderr] } }).io,
      request,
    )

  expect(await outcome('bad svg')).toEqual({ error: 'bad svg' })
  expect(await outcome('')).toEqual({ error: 'resvg exited 1' })
})

test('a failed conversion is not moved into place', async () => {
  const { io, runs } = fakeIo([], { sh: PNG_1600x400 }, { fails: { magick: [1, 'bad'] } })

  await new Pipeline(registryOf()).image(io, JPEG)

  expect(runs.map((argv) => argv[0])).not.toContain('mv')
})

test('without magick a JPEG is converted by sips, and a magick that times out is an error, not a reason to try sips', async () => {
  const sips = fakeIo(['magick'], { sh: PNG_1600x400 })
  await new Pipeline(registryOf()).image(sips.io, JPEG)
  const raw = imagePath(JPEG.base64).replace(/\.png$/, '.jpeg')
  expect(sips.runs.find((argv) => argv[0] === 'sips')).toEqual([
    'sips',
    '-s',
    'format',
    'png',
    raw,
    '--out',
    expect.stringMatching(/\.png$/),
  ])

  const timedOut = fakeIo([], { sh: PNG_1600x400 }, { throws: { magick: 'timed out' } })
  expect(await new Pipeline(registryOf()).image(timedOut.io, JPEG)).toEqual({ error: 'timed out' })
  expect(timedOut.runs.map((argv) => argv[0])).not.toContain('sips')
})

test("an image's size is read from a header that base64 wraps and ends with a newline", async () => {
  const wrapped = `${PNG_1600x400.slice(0, 20)}\n${PNG_1600x400.slice(20)}\n`
  const { io } = fakeIo([], { sh: wrapped })

  expect(await new Pipeline(registryOf()).image(io, IMAGE)).toMatchObject({ width: 1600, height: 400 })
})

test('an fc-match that fails or names no family leaves resvg its own sans-serif family', async () => {
  for (const world of [{ fails: { 'fc-match': [1, ''] } }, { stdout: { 'fc-match': ' \n' } }] satisfies World[]) {
    const { io, runs, stdins } = fakeIo([], {}, world)
    const pipeline = new Pipeline(registryOf(fake('a', async () => ({ kind: 'svg', svg: '<svg/>' }))))

    expect(await pipeline.code(io, request)).toMatchObject({ width: 800 })
    expect(runs.find((argv) => argv[0] === 'resvg')).not.toContain('--sans-serif-family')
    expect(runs.find((argv) => argv[0] === 'fc-match')).toEqual(['fc-match', '-f', '%{family[0]}', 'sans-serif'])
    expect(stdins[runs.findIndex((argv) => argv[0] === 'fc-match')]).toBe('')
  }
})

test('a diagram already cached at its scale, or at 1x, is drawn from the cache without rendering', async () => {
  let renders = 0
  const svg = fake('a', async () => (renders++, { kind: 'svg', svg: '<svg/>' }))
  const cached = async (suffix: string, scale = 2) => {
    const { io } = fakeIo([], {}, { exists: (path) => path.endsWith(suffix) })
    return new Pipeline(registryOf(svg)).code(io, { ...request, scale })
  }

  expect(await cached('@2x.png')).toMatchObject({ path: expect.stringMatching(/@2x\.png$/), width: 800 })
  expect(await cached('@1x.png')).toMatchObject({ path: expect.stringMatching(/@1x\.png$/), width: 1600 })
  expect(renders).toBe(0)
  expect(await cached('@2x.png', 1)).toMatchObject({ path: expect.stringMatching(/@1x\.png$/) })
  expect(await cached('@1x.png', 0.5)).toMatchObject({ path: expect.stringMatching(/@1x\.png$/), width: 1600 })
  expect(renders).toBe(1)
})

test('a failing renderer hands the block to one that draws it', async () => {
  const { io } = fakeIo()
  const pipeline = new Pipeline(
    registryOf(
      fake('a', async () => ({ error: 'first' })),
      fake('b', async () => ({ kind: 'svg', svg: '<svg/>' })),
    ),
  )

  expect(await pipeline.code(io, request)).toMatchObject({ width: 800 })
})

test('an fc-match that times out leaves the diagram drawn in resvg’s own family, and a later diagram looks again', async () => {
  let lookups = 0
  const { io, runs } = fakeIo([], {}, { stdout: { 'fc-match': 'DejaVu Sans' } })
  const timingOut: Io = {
    ...io,
    run: (argv, init) =>
      argv[0] === 'fc-match' && lookups++ === 0 ? Promise.reject(new Error('timed out')) : io.run(argv, init),
  }
  const pipeline = new Pipeline(registryOf(fake('a', async () => ({ kind: 'svg', svg: '<svg/>' }))))

  expect(await pipeline.code(timingOut, request)).toMatchObject({ width: 800, height: 200 })
  expect(runs.find((argv) => argv[0] === 'resvg')).not.toContain('--sans-serif-family')

  expect(await pipeline.code(timingOut, { ...request, source: 'y' })).toMatchObject({ width: 800 })
  expect(lookups).toBe(2)
  expect(runs.filter((argv) => argv[0] === 'resvg').at(-1)).toEqual(
    expect.arrayContaining(['--sans-serif-family', 'DejaVu Sans']),
  )
})

test('renders waiting on one fc-match that times out are all drawn in resvg’s own family, from that one lookup', async () => {
  let lookups = 0
  let fail = (_: Error) => {}
  const { io, runs } = fakeIo([], {}, { stdout: { 'fc-match': 'DejaVu Sans' } })
  const timingOut: Io = {
    ...io,
    run: (argv, init) =>
      argv[0] === 'fc-match' ? (lookups++, new Promise((_, reject) => (fail = reject))) : io.run(argv, init),
  }
  const pipeline = new Pipeline(registryOf(fake('a', async () => ({ kind: 'svg', svg: '<svg/>' }))))

  const drawn = ['x', 'y', 'z'].map((source) => pipeline.code(timingOut, { ...request, source }))
  for (let i = 0; i < 20; i++) await Promise.resolve()
  fail(new Error('timed out'))

  for (const outcome of await Promise.all(drawn)) expect(outcome).toMatchObject({ width: 800 })
  expect(lookups).toBe(1)
  const resvgs = runs.filter((argv) => argv[0] === 'resvg')
  expect(resvgs).toHaveLength(3)
  for (const argv of resvgs) expect(argv).not.toContain('--sans-serif-family')
})

test('a render waiting on the fc-match of a render that was dropped looks the family up itself', async () => {
  let lookups = 0
  let fail = (_: Error) => {}
  const { io, runs } = fakeIo([], {}, { stdout: { 'fc-match': 'DejaVu Sans' } })
  const drop = new AbortController()
  const run: Io['run'] = (argv, init) =>
    argv[0] === 'fc-match' && lookups++ === 0 ? new Promise((_, reject) => (fail = reject)) : io.run(argv, init)
  const pipeline = new Pipeline(registryOf(fake('a', async () => ({ kind: 'svg', svg: '<svg/>' }))))

  const dropped = pipeline.code({ ...io, run, signal: drop.signal }, request).catch((error: unknown) => error)
  const waiting = pipeline.code({ ...io, run }, { ...request, source: 'y' })
  for (let i = 0; i < 20; i++) await Promise.resolve()
  drop.abort()
  fail(new Error('aborted'))

  expect(await waiting).toMatchObject({ width: 800 })
  expect(await dropped).not.toMatchObject({ width: 800 })
  expect(lookups).toBe(2)
  expect(runs.filter((argv) => argv[0] === 'resvg')).toEqual([
    expect.arrayContaining(['--sans-serif-family', 'DejaVu Sans']),
  ])
})
