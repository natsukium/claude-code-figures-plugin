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

const DROPPED = '$.process.run(sh) aborted'

// The engine rejects the runs of a render it dropped.
const droppingFirstRun = (io: Io): Io => {
  let dropped = false
  return {
    ...io,
    run: async (argv, init) => {
      if (dropped) return io.run(argv, init)
      dropped = true
      throw new Error(DROPPED)
    },
  }
}

test('an image whose render was dropped is drawn by the next render, not kept as an error', async () => {
  const io = droppingFirstRun(fakeIo([], { sh: PNG_1600x400 }).io)
  const pipeline = new Pipeline(registryOf())
  const image = { base64: PNG_1600x400, mime: 'image/png' }

  expect(await pipeline.image(io, image)).toEqual({ error: DROPPED })
  expect(await pipeline.image(io, image)).toMatchObject({ width: 1600, height: 400 })
})

test('a render that joined the job of a dropped render draws the image itself', async () => {
  const io = droppingFirstRun(fakeIo([], { sh: PNG_1600x400 }).io)
  const pipeline = new Pipeline(registryOf())
  const image = { base64: PNG_1600x400, mime: 'image/png' }

  const dropped = pipeline.image(io, image)
  const joined = pipeline.image(io, image)

  expect(await dropped).toEqual({ error: DROPPED })
  expect(await joined).toMatchObject({ width: 1600, height: 400 })
})
