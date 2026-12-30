import { expect, test } from 'vitest'

import manifest from '../.claude-plugin/plugin.json' with { type: 'json' }
import { parseConfig, withCellPixels } from '../lib/config'

test('the renderers option is split on commas, trimmed, and empty entries dropped', () => {
  expect(parseConfig({ renderers: ' mmdc, ,mmdr ' }).renderers).toEqual(['mmdc', 'mmdr'])
})

test('unset options take the defaults the manifest declares, so the two cannot drift apart', () => {
  const defaults = Object.fromEntries(Object.entries(manifest.userConfig).map(([key, option]) => [key, option.default]))
  expect(parseConfig({})).toEqual(parseConfig(defaults))
  expect(parseConfig({})).toEqual({
    theme: 'auto',
    background: 'transparent',
    scale: 2,
    cellWidthPx: 8,
    cellAspect: 2.1,
    maxColumns: 120,
    maxRows: 30,
    toolImages: true,
    toolImageMaxRows: 12,
    renderers: [],
  })
})

test('set options are read as their types', () => {
  expect(
    parseConfig({
      theme: 'dark',
      background: '#000',
      scale: '3',
      cell_width_px: 9,
      cell_aspect: 2.5,
      max_columns: 80,
      max_rows: 20,
      tool_images: false,
      tool_image_max_rows: 6,
    }),
  ).toMatchObject({
    theme: 'dark',
    background: '#000',
    scale: 3,
    cellWidthPx: 9,
    cellAspect: 2.5,
    maxColumns: 80,
    maxRows: 20,
    toolImages: false,
    toolImageMaxRows: 6,
  })
})

test("the cell's reported size sets its aspect over the option, and leaves the layout width alone", () => {
  const config = parseConfig({ cell_aspect: 2.5, cell_width_px: 8 })
  expect(withCellPixels(config, { width: 18, height: 36 })).toEqual({ ...config, cellAspect: 2 })
})

test.each([undefined, { width: 0, height: 0 }, { width: 9, height: 0 }, { width: 0, height: 18 }])(
  'with a cell size of %o, the cell_aspect option stands',
  (cell) => {
    expect(withCellPixels(parseConfig({ cell_aspect: 2.5 }), cell).cellAspect).toBe(2.5)
  },
)
