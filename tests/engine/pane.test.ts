import type { On, PromptOrigin, SessionMessage } from 'claude-code'
import { expect, test, type Engine } from 'claude-code/testing'

import { fence, missing, PNG_1600x400, PNG_400x1600, readImage, stubWorld } from './support'

const transcript: SessionMessage[] = [
  { role: 'user', text: 'draw it', toolUses: [] },
  { role: 'assistant', text: fence('dot', 'digraph { a -> b }'), toolUses: [] },
  {
    role: 'assistant',
    text: '',
    toolUses: [{ tool_use_id: 'toolu_1', tool: 'Read', input: {}, result: readImage('image/png'), text: '' }],
  },
]

const mountPane = ($: Engine, placement: 'dock' | 'inline' | 'full' = 'inline', bodyRows = 3, viewportRows = 40) =>
  $.ui.mount({
    plugin: 'figures',
    surface: 'terminal',
    component: 'Pane',
    requestId: 'figures',
    props: {
      title: 'Figures',
      isFocused: true,
      bodyColumns: 100,
      placement,
      scroll: { offset: 0, bodyRows },
      view: {},
    },
    viewport: { columns: 104, rows: viewportRows, isFullscreen: placement === 'full' },
  })

const stubTranscript = (on: On, messages: SessionMessage[]) => on('session.messages', async () => ({ value: messages }))

const stubTall = (on: On) => {
  stubWorld(on, { png: PNG_400x1600 })
  stubTranscript(on, [{ role: 'assistant', text: fence('dot', 'digraph { a -> b }'), toolUses: [] }])
}

test('the figures pane shows the newest picture of the transcript first, as wide as the pane', async ($, on) => {
  stubWorld(on)
  stubTranscript(on, transcript)

  const ui = await mountPane($)

  expect(await ui.find({ text: /2\/2 Read$/ })).toBeDefined()
  expect((await ui.find({ type: 'Image' }))?.props).toMatchObject({
    source: { file: expect.stringMatching(/img-[0-9a-f]{64}\.png$/) },
    columns: 100,
  })
})

test('Prev in the figures pane steps back to the earlier diagram', async ($, on) => {
  stubWorld(on)
  stubTranscript(on, transcript)

  const ui = await mountPane($)
  await ui.press({ key: 'prev' })

  expect(await ui.find({ text: /1\/2 dot$/ })).toBeDefined()
})

test('Open in the figures pane hands the PNG to open, then xdg-open when open is missing', async ($, on) => {
  const { runs } = stubWorld(on, { respond: (argv) => (argv[0] === 'open' ? missing('open') : undefined) })
  stubTranscript(on, transcript)

  const ui = await mountPane($)
  await ui.press({ key: 'open' })

  expect(runs.find((argv) => argv[0] === 'xdg-open')?.[1]).toMatch(/img-[0-9a-f]{64}\.png$/)
})

test('the figures pane includes an image sent with SendUserFile', async ($, on) => {
  stubWorld(on)
  stubTranscript(on, [
    {
      role: 'assistant',
      text: '',
      toolUses: [
        {
          tool_use_id: 'toolu_1',
          tool: 'SendUserFile',
          input: {},
          result: { attachments: [{ path: '/repo/sent.png', size: 1, isImage: true, media_type: 'image/png' }] },
          text: '',
        },
      ],
    },
  ])

  const ui = await mountPane($)

  expect(await ui.find({ text: /1\/1 SendUserFile$/ })).toBeDefined()
  expect((await ui.find({ type: 'Image' }))?.props).toMatchObject({
    source: { file: expect.stringMatching(/img-[0-9a-f]{64}\.png$/) },
  })
})

test('the figures pane says so when nothing has been drawn', async ($, on) => {
  stubWorld(on)
  stubTranscript(on, [{ role: 'user', text: 'hi', toolUses: [] }])

  const ui = await mountPane($)

  expect(await ui.find({ text: /No diagrams or images/ })).toBeDefined()
})

test('an inline figures pane sizes a tall picture by the terminal height, not by the rows it drew last', async ($, on) => {
  stubTall(on)

  const ui = await mountPane($, 'inline', 3)

  expect((await ui.find({ type: 'Image' }))?.props).toMatchObject({ rows: 26 })
})

test('a docked figures pane fits a tall picture into its body, less the header row', async ($, on) => {
  stubTall(on)

  const ui = await mountPane($, 'dock', 20)

  expect((await ui.find({ type: 'Image' }))?.props).toMatchObject({ rows: 19 })
})

test('an inline figures pane in a tall terminal is not held to max_rows', async ($, on) => {
  stubTall(on)

  const ui = await mountPane($, 'inline', 3, 70)

  // 400x1600 at 2x is drawn whole in 48 rows, more than max_rows' 30.
  expect((await ui.find({ type: 'Image' }))?.props).toMatchObject({ rows: 48, columns: 25 })
})

test('a figures pane seated full fits a tall picture into its body, less the header row', async ($, on) => {
  stubTall(on)

  const ui = await mountPane($, 'full', 40)

  expect((await ui.find({ type: 'Image' }))?.props).toMatchObject({ rows: 39 })
})

test('with several pictures, the figures pane draws a numbered thumbnail of each under the picture', async ($, on) => {
  stubWorld(on)
  stubTranscript(on, transcript)

  const ui = await mountPane($)

  expect(await ui.find({ type: 'Button', key: 'thumb-0' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'thumb-1' })).toBeDefined()
})

test('thumbnail cards share one height with the picture at the foot, so their numbers line up whatever the shape', async ($, on) => {
  stubWorld(on)
  stubTranscript(on, transcript)

  const ui = await mountPane($)

  for (const key of ['thumb-0', 'thumb-1']) {
    const card = await ui.find({ type: 'Button', key })
    expect((card?.children[0] as { props?: unknown } | undefined)?.props).toMatchObject({
      height: 5,
      justifyContent: 'flex-end',
    })
  }
})

test('pressing a thumbnail in the figures pane shows that picture', async ($, on) => {
  stubWorld(on)
  stubTranscript(on, transcript)

  const ui = await mountPane($)
  await ui.press({ key: 'thumb-0' })

  expect(await ui.find({ text: /1\/2 dot$/ })).toBeDefined()
})

const stubTallPair = (on: On) => {
  stubWorld(on, { png: PNG_400x1600 })
  stubTranscript(on, [
    { role: 'assistant', text: fence('dot', 'digraph { a -> b }'), toolUses: [] },
    { role: 'assistant', text: fence('dot', 'digraph { c -> d }'), toolUses: [] },
  ])
}

const imageRows = async (ui: Awaited<ReturnType<typeof mountPane>>) =>
  (await ui.findAll({ type: 'Image' })).map((image) => image.props.rows)

test('a full figures pane with thumbnails gives the picture its body less the header and the strip', async ($, on) => {
  stubTallPair(on)

  const ui = await mountPane($, 'full', 40)

  // 39 body rows: 33 for the picture, a blank row, 4 for thumbnails, 1 for their numbers.
  expect(await imageRows(ui)).toEqual([33, 4, 4])
})

test('a docked figures pane with thumbnails gives the picture its body less the header and the strip', async ($, on) => {
  stubTallPair(on)

  const ui = await mountPane($, 'dock', 20)

  expect(await imageRows(ui)).toEqual([13, 4, 4])
})

test('a docked figures pane too short for thumbnails leaves them out', async ($, on) => {
  stubWorld(on)
  stubTranscript(on, transcript)

  const ui = await mountPane($, 'dock', 10)

  expect(await ui.find({ type: 'Button', key: 'thumb-0' })).toBeUndefined()
})

test('the picture chosen in the figures pane is kept with the transcript', async ($, on) => {
  stubWorld(on)
  stubTranscript(on, transcript)
  const writes: unknown[] = []
  on('state.set', async (_, e, next) => {
    if (e.key === 'selected') writes.push({ value: e.value, lasts: e.lasts })
    return next(e)
  })

  const ui = await mountPane($)
  await ui.press({ key: 'prev' })

  expect(writes).toEqual([{ value: 0, lasts: 'transcript' }])
})

test('opened without a choice, the figures pane shows the newest picture the transcript drew too small', async ($, on) => {
  stubWorld(on)
  stubTranscript(on, [
    ...transcript.slice(0, 2),
    { role: 'assistant', text: fence('mermaid', 'flowchart LR\n  A --> B'), toolUses: [] },
    transcript[2]!,
  ])

  const ui = await mountPane($)

  // The Read screenshot is the newest, but only it was drawn as a thumbnail
  // too small to read; the diagrams, at 1600x400, fit their 120 columns.
  expect(await ui.find({ text: /3\/3 Read$/ })).toBeDefined()
})

const submitAndRecordCloses = async ($: Engine, on: On, origin: PromptOrigin) => {
  const closed: string[] = []
  on('ui.close', async (_, e) => {
    closed.push(e.id)
    return { value: undefined }
  })
  on('prompt.submit', async (_, e) => ({ text: e.text }))
  const submitted = await $.prompt.submit({ text: 'next question', wait: false, origin })
  return { closed, submitted }
}

test('submitting the next prompt from the composer closes the figures pane and lets the prompt through', async ($, on) => {
  expect(await submitAndRecordCloses($, on, { kind: 'composer' })).toEqual({
    closed: ['figures'],
    submitted: { text: 'next question' },
  })
})

test('a prompt sent through Remote Control closes the figures pane', async ($, on) => {
  expect((await submitAndRecordCloses($, on, { kind: 'bridge' })).closed).toEqual(['figures'])
})

test('a task notification arriving as a prompt leaves the figures pane open', async ($, on) => {
  expect((await submitAndRecordCloses($, on, { kind: 'task-notification' })).closed).toEqual([])
})

// Before 2.1.296 the typings also ask for origin and presentation, which the engine
// stamps itself; the minimum version runs the call as it is.
const runFigures = ($: Engine) =>
  ($.command.run as (input: { command: string; args: string }) => Promise<unknown>)({
    command: 'figures',
    args: '',
  })

const stubSelection = (on: On, selection: { text: string; requestId?: string }) => {
  on('ui.selection', async () => ({ value: selection }))
  on('ui.open', async () => ({ value: { isPlaced: true } }))
}

test('/figures asks for the whole window', async ($, on) => {
  stubWorld(on)
  stubTranscript(on, transcript)
  on('ui.selection', async () => ({ value: undefined }))
  const opens: unknown[] = []
  on('ui.open', async (_, e) => {
    opens.push(e.placement)
    return { value: { isPlaced: true } }
  })

  await runFigures($)

  expect(opens).toEqual(['full'])
})

test('/figures run with diagram source selected opens the pane on that diagram', async ($, on) => {
  stubWorld(on)
  stubTranscript(on, transcript)
  stubSelection(on, { text: 'a -> b' })

  await runFigures($)
  const ui = await mountPane($)

  expect(await ui.find({ text: /1\/2 dot$/ })).toBeDefined()
})

test('/figures run with a tool row selected opens the pane on that tool image', async ($, on) => {
  stubWorld(on)
  stubTranscript(on, transcript)
  stubSelection(on, { text: 'Read 1 image', requestId: 'toolu_1' })
  const ui = await mountPane($)
  await ui.press({ key: 'prev' })

  await runFigures($)

  expect(await ui.find({ text: /2\/2 Read$/ })).toBeDefined()
})

test('/figures run with unrelated text selected keeps the picture the pane would show', async ($, on) => {
  stubWorld(on)
  stubTranscript(on, transcript)
  stubSelection(on, { text: 'draw it' })
  const ui = await mountPane($)
  await ui.press({ key: 'prev' })

  await runFigures($)

  expect(await ui.find({ text: /1\/2 dot$/ })).toBeDefined()
})

test('/figures run with a collapsed tool group selected opens the pane on the image in that group', async ($, on) => {
  stubWorld(on)
  stubTranscript(on, transcript)
  stubSelection(on, { text: 'Read 1 file', requestId: 'collapsed-1' })
  await $.ui.mount({
    plugin: 'figures',
    surface: 'terminal',
    component: 'ToolGroup',
    requestId: 'collapsed-1',
    props: {
      calls: [
        {
          tool_use_id: 'toolu_1',
          tool: 'Read',
          input: {},
          isRunning: false,
          isErrored: false,
          isInterrupted: false,
          output: readImage('image/png'),
        },
      ],
      isActive: false,
      isExpanded: false,
    },
    viewport: { columns: 104, rows: 40 },
  })
  const ui = await mountPane($)
  await ui.press({ key: 'prev' })

  await runFigures($)

  expect(await ui.find({ text: /2\/2 Read$/ })).toBeDefined()
})

test('/figures run again lists the pictures drawn since the pane was last drawn', async ($, on) => {
  stubWorld(on)
  const messages = transcript.slice(0, 2)
  stubTranscript(on, messages)
  stubSelection(on, { text: '' })
  const ui = await mountPane($)
  expect(await ui.find({ text: /1\/1 dot$/ })).toBeDefined()

  messages.push(transcript[2]!)
  await runFigures($)

  expect(await ui.find({ text: /2\/2 Read$/ })).toBeDefined()
})

test('in fullscreen, the figures pane lists the tool images whose rows are left to Claude Code', async ($, on) => {
  stubWorld(on)
  stubTranscript(on, transcript)

  const ui = await mountPane($, 'full', 40)

  expect(await ui.find({ text: /2\/2 Read$/ })).toBeDefined()
})

test('the figures pane shapes its picture by the cell size the terminal reports', async ($, on) => {
  stubWorld(on, { cellPixels: { width: 10, height: 30 } })
  stubTranscript(on, transcript)

  const ui = await mountPane($)

  expect((await ui.find({ type: 'Image' }))?.props).toMatchObject({ columns: 100, rows: 8 })
})

test('inside tmux, the figures pane sends its picture and thumbnails as bytes', async ($, on) => {
  stubWorld(on, { env: { TMUX: '/tmp/tmux-1000/default,1,0' }, exists: () => true })
  stubTranscript(on, transcript)

  const ui = await mountPane($, 'full', 40)

  const images = await ui.findAll({ type: 'Image' })
  expect(images).toHaveLength(3)
  for (const image of images) expect(image.props).toMatchObject({ source: { png: PNG_1600x400 } })
})
