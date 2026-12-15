import { expect, test } from 'vitest'

import { blocksIn } from '../hooks/detect/markdown'
import { imagesIn, readSvgIn, sentFilesIn } from '../hooks/detect/tool-output'
import { createRegistry } from '../hooks/renderers/index'

const fence = (lang: string, body: string) => `\`\`\`${lang}\n${body}\n\`\`\`\n`

test('blocksIn finds display math and figure fences in reply order, resolving aliases, but not math inside other fences', () => {
  const text = [
    'Energy: $$E = mc^2$$ and inline $x$ stays text.',
    fence('sh', 'echo "$$ not math $$"'),
    '\\[ a^2 + b^2 = c^2 \\]',
    fence('latex', '\\sum_i x_i'),
    fence('latex', '\\documentclass{article}\n\\begin{document}hi\\end{document}'),
    fence('graphviz', 'digraph { a -> b }'),
    fence('Mermaid', 'flowchart LR'),
  ].join('\n')

  expect(blocksIn(text, createRegistry([]))).toEqual([
    { lang: 'math', source: 'E = mc^2' },
    { lang: 'math', source: 'a^2 + b^2 = c^2' },
    { lang: 'math', source: '\\sum_i x_i\n' },
    { lang: 'dot', source: 'digraph { a -> b }\n' },
    { lang: 'mermaid', source: 'flowchart LR\n' },
  ])
})

test('imagesIn reads the Read, MCP content, and API image shapes and skips other types', () => {
  const output = [
    { type: 'image', file: { base64: 'AAA', type: 'image/png' } },
    { type: 'text', text: 'caption' },
    { content: [{ type: 'image', data: 'BBB', mimeType: 'image/jpeg' }] },
    { type: 'image', source: { type: 'base64', data: 'CCC', media_type: 'image/webp' } },
    { type: 'image', data: 'DDD', mimeType: 'image/svg+xml' },
  ]

  expect(imagesIn(output)).toEqual([
    { base64: 'AAA', mime: 'image/png' },
    { base64: 'BBB', mime: 'image/jpeg' },
    { base64: 'CCC', mime: 'image/webp' },
  ])
})

test('sentFilesIn takes the raster images and SVGs SendUserFile sent by media type, inferring a missing one from the extension', () => {
  const output = {
    attachments: [
      { path: '/repo/shot.png', size: 1, isImage: true, media_type: 'image/png' },
      { path: '/repo/report.pdf', size: 1, isImage: false, media_type: 'application/pdf' },
      { path: '/repo/photo.JPG', size: 1, isImage: true },
      { path: '/repo/diagram.svg', size: 1, isImage: false, media_type: 'image/svg+xml' },
      { path: '/repo/photo.heic', size: 1, isImage: true, media_type: 'image/heic' },
    ],
  }

  expect(sentFilesIn('SendUserFile', output)).toEqual([
    { path: '/repo/shot.png', mime: 'image/png' },
    { path: '/repo/photo.JPG', mime: 'image/jpeg' },
    { path: '/repo/diagram.svg', mime: 'image/svg+xml' },
  ])
})

test('sentFilesIn ignores attachments from tools other than SendUserFile', () => {
  const output = { attachments: [{ path: '/repo/shot.png', size: 1, isImage: true, media_type: 'image/png' }] }

  expect(sentFilesIn('SomeMcpTool', output)).toEqual([])
})

test('imagesIn skips an image whose bytes Code Mode moved to the REPL result', () => {
  const note = '[2168 base64 chars — image bytes moved to the REPL result, subject to its per-result image cap]'
  const output = { type: 'image', file: { base64: note, type: 'image/png', originalSize: 1624 } }

  expect(imagesIn(output)).toEqual([])
})

test('imagesIn stops at its limit', () => {
  const output = Array.from({ length: 10 }, () => ({ type: 'image', data: 'A', mimeType: 'image/png' }))

  expect(imagesIn(output, 2)).toHaveLength(2)
})

const readText = (filePath: string, content: string, lines: { startLine?: number; numLines?: number } = {}) => ({
  type: 'text',
  file: { filePath, content, startLine: lines.startLine ?? 1, numLines: lines.numLines ?? 3, totalLines: 3 },
})

test('readSvgIn takes the source of an SVG Read returned whole', () => {
  expect(readSvgIn('Read', readText('/repo/Diagram.SVG', '<svg/>'))).toBe('<svg/>')
})

test('readSvgIn skips a partial read, other files, and other tools', () => {
  expect(readSvgIn('Read', readText('/repo/diagram.svg', '<svg', { numLines: 1 }))).toBeUndefined()
  expect(readSvgIn('Read', readText('/repo/diagram.svg', '</svg>', { startLine: 3, numLines: 1 }))).toBeUndefined()
  expect(readSvgIn('Read', readText('/repo/notes.txt', '<svg/>'))).toBeUndefined()
  expect(readSvgIn('Grep', readText('/repo/diagram.svg', '<svg/>'))).toBeUndefined()
})

const image = (data = 'AAA') => ({ type: 'image', data, mimeType: 'image/png' })

test('imagesIn looks six levels deep, through arrays and objects alike, and no further', () => {
  const nest = (depth: number, wrap: (inner: unknown) => unknown) => {
    let value: unknown = image()
    for (let i = 0; i < depth; i++) value = wrap(value)
    return value
  }
  for (const wrap of [(inner: unknown) => [inner], (inner: unknown) => ({ content: inner })]) {
    expect(imagesIn(nest(6, wrap))).toHaveLength(1)
    expect(imagesIn(nest(7, wrap))).toHaveLength(0)
  }
})

test('imagesIn stops at its limit inside nested content too', () => {
  expect(imagesIn([{ content: [image(), image(), image()] }, image()], 2)).toHaveLength(2)
})

test('imagesIn takes an image only when its type says so and its bytes and media type are strings', () => {
  expect(
    imagesIn([
      null,
      7,
      'image',
      { type: 'image' },
      { type: 'text', data: 'AAA', mimeType: 'image/png' },
      { type: 'image', data: 123, mimeType: 'image/png' },
      { type: 'image', data: 'AAA', mimeType: 7 },
      { type: 'image', data: 'AAA', mimeType: 'x image/png' },
      { type: 'image', data: 'AAA', mimeType: 'image/pngx' },
    ]),
  ).toEqual([])
})

test('imagesIn takes base64 broken across lines, and every raster type resvg is not needed for', () => {
  expect(imagesIn([{ type: 'image', data: 'AA\nBB\r\n', mimeType: 'image/gif' }])).toEqual([
    { base64: 'AA\nBB\r\n', mime: 'image/gif' },
  ])
})

test('sentFilesIn infers the media type of each image extension it draws', () => {
  const sent = (path: string) => sentFilesIn('SendUserFile', { attachments: [{ path, media_type: 1 }] })
  expect(['a.png', 'a.jpg', 'a.jpeg', 'a.gif', 'a.webp', 'a.svg'].map(sent)).toEqual([
    [{ path: 'a.png', mime: 'image/png' }],
    [{ path: 'a.jpg', mime: 'image/jpeg' }],
    [{ path: 'a.jpeg', mime: 'image/jpeg' }],
    [{ path: 'a.gif', mime: 'image/gif' }],
    [{ path: 'a.webp', mime: 'image/webp' }],
    [{ path: 'a.svg', mime: 'image/svg+xml' }],
  ])
  expect(sent('README')).toEqual([])
  expect(sentFilesIn('SendUserFile', { attachments: [{ path: 'shot', media_type: 'image/png' }] })).toEqual([
    { path: 'shot', mime: 'image/png' },
  ])
  expect(sent('a.txt')).toEqual([])
})

test('sentFilesIn skips attachments without a path, and a result that is not a list of them', () => {
  expect(sentFilesIn('SendUserFile', null)).toEqual([])
  expect(sentFilesIn('SendUserFile', 'a.png')).toEqual([])
  expect(sentFilesIn('SendUserFile', { attachments: { path: 'a.png' } })).toEqual([])
  expect(sentFilesIn('SendUserFile', { attachments: [null, 'a.png', { path: 1 }, { path: 'b.png' }] })).toEqual([
    { path: 'b.png', mime: 'image/png' },
  ])
})

test('sentFilesIn stops at its limit', () => {
  const attachments = Array.from({ length: 5 }, (_, i) => ({ path: `${i}.png` }))
  expect(sentFilesIn('SendUserFile', { attachments }, 2)).toEqual([
    { path: '0.png', mime: 'image/png' },
    { path: '1.png', mime: 'image/png' },
  ])
})

test('readSvgIn skips a read cut short by the token cap, and results not shaped like a text read', () => {
  const whole = readText('/repo/diagram.svg', '<svg/>')
  expect(readSvgIn('Read', { ...whole, file: { ...whole.file, truncatedByTokenCap: true } })).toBeUndefined()
  expect(readSvgIn('Read', { ...whole, file: { ...whole.file, truncatedByTokenCap: false } })).toBe('<svg/>')
  for (const output of [
    null,
    'text',
    { ...whole, type: 'image' },
    { type: 'text' },
    { ...whole, file: { ...whole.file, filePath: 1 } },
    { ...whole, file: { ...whole.file, content: 1 } },
  ]) {
    expect(readSvgIn('Read', output), JSON.stringify(output)).toBeUndefined()
  }
})

test('a fence opens and closes only at the start of a line, and its closing line holds nothing but spaces', () => {
  const catalog = createRegistry([])
  expect(blocksIn('see ```mermaid\nflowchart LR\n```\n', catalog)).toEqual([])
  expect(blocksIn('```mermaid\nA --> B ``` x\nC\n```\n', catalog)).toEqual([
    { lang: 'mermaid', source: 'A --> B ``` x\nC\n' },
  ])
  expect(blocksIn('```mermaid\nA\n```x\nB\n``` \t\n', catalog)).toEqual([{ lang: 'mermaid', source: 'A\n```x\nB\n' }])
  expect(blocksIn('```  dot  \na -> b\n```', catalog)).toEqual([{ lang: 'dot', source: 'a -> b\n' }])
  expect(blocksIn('```dot\na ```\nb\n```', catalog)).toEqual([{ lang: 'dot', source: 'a ```\nb\n' }])
})

test('display math after the last fence is drawn too', () => {
  expect(blocksIn(`${fence('dot', 'a')}then $$x$$`, createRegistry([]))).toEqual([
    { lang: 'dot', source: 'a\n' },
    { lang: 'math', source: 'x' },
  ])
})

test('display math with nothing in it is not drawn', () => {
  expect(blocksIn('$$  $$ and \\[ \\]', createRegistry([]))).toEqual([])
})
