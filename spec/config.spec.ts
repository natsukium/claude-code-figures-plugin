import { expect, test } from 'vitest'

import manifest from '../.claude-plugin/plugin.json' with { type: 'json' }
import { parseConfig, withMeasuredCell } from '../lib/config'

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

test('a measured cell sets the aspect and nothing else', () => {
  const config = parseConfig({})
  expect(withMeasuredCell(config, { width: 20, height: 30 })).toEqual({ ...config, cellAspect: 1.5 })
})

test.each([undefined, { width: 0, height: 30 }, { width: 20, height: 0 }])(
  'without a usable measurement (%o), the cell_aspect option stands',
  (cell) => {
    expect(withMeasuredCell(parseConfig({ cell_aspect: 2.5 }), cell).cellAspect).toBe(2.5)
  },
)
