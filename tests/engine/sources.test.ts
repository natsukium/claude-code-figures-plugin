import { expect, test } from 'claude-code/testing'

import { fence, missing, mountReply, PNG_1600x400, result, stubWorld } from './support'

const MIB = 1024 * 1024
const TMUX = { TMUX: '/tmp/tmux-1000/default,1,0' }
const isCopy = (path: string) => /-w\d+\.png$/.test(path)
// Rendered pictures are there, and copies are not until a program makes them.
const world = (size: (path: string) => number) => {
  const made = new Set<string>()
  return {
    env: TMUX,
    size,
    exists: (path: string) => !isCopy(path) || made.has(path),
    respond: (argv: readonly string[]) => {
      if (argv[0] === 'mv') made.add(argv[2]!)
      return result(0, '<svg/>')
    },
  }
}
const widths = (runs: string[][]) => runs.filter((argv) => argv[0] === 'magick').map((argv) => argv[3])

test('inside tmux, where the terminal opens no file, a picture is sent as its bytes', async ($, on) => {
  const { runs } = stubWorld(
    on,
    world(() => 1000),
  )

  const ui = await mountReply($)

  expect((await ui.find({ type: 'Image' }))?.props).toMatchObject({ source: { png: PNG_1600x400 }, columns: 100 })
  expect(widths(runs)).toEqual([])
})

test('a picture over 2 MiB is shrunk until its copy fits, by the share its size is over', async ($, on) => {
  const { runs } = stubWorld(
    on,
    world((path) => (!isCopy(path) ? 8 * MIB : path.includes('-w720') ? 3 * MIB : MIB)),
  )

  const ui = await mountReply($)

  expect((await ui.find({ type: 'Image' }))?.props).toMatchObject({ source: { png: PNG_1600x400 }, columns: 100 })
  // 1600 px wide, so half as wide for a quarter of 8 MiB, less a tenth; then by 2 MiB of 3.
  expect(widths(runs)).toEqual(['720x', '529x'])
})

test('a large and a small picture that fit 2 MiB together are both sent whole', async ($, on) => {
  let first: string | undefined
  const { runs } = stubWorld(
    on,
    world((path) => (path === (first ??= path) ? 1.5 * MIB : 100)),
  )

  const ui = await mountReply($, fence('dot', 'digraph { a }') + fence('dot', 'digraph { b }'))

  expect(await ui.findAll({ type: 'Image' })).toHaveLength(2)
  expect(widths(runs)).toEqual([])
})

test('two pictures over 2 MiB together are both shrunk', async ($, on) => {
  const { runs } = stubWorld(
    on,
    world((path) => (isCopy(path) ? 1000 : 1.5 * MIB)),
  )

  const ui = await mountReply($, fence('dot', 'digraph { a }') + fence('dot', 'digraph { b }'))

  expect(await ui.findAll({ type: 'Image' })).toHaveLength(2)
  expect(widths(runs)).toHaveLength(2)
})

test('a picture too large to send, with no program to shrink it, says so in its place', async ($, on) => {
  stubWorld(on, {
    ...world(() => 8 * MIB),
    respond: (argv) => (['magick', 'sips'].includes(argv[0]!) ? missing(argv[0]!) : result(0, '<svg/>')),
  })

  const ui = await mountReply($)

  expect(await ui.find({ type: 'Image' })).toBeUndefined()
  expect(
    await ui.find({ text: /\[mermaid 1\] too large to send to this terminal without magick or sips/ }),
  ).toBeDefined()
})
