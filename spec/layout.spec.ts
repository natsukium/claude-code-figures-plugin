import { describe, expect, test } from 'vitest'

import { fitCells, inline, pane, stripWindow, thumbnail } from '../lib/layout'

const cell = { cellWidthPx: 8, cellAspect: 2 }
const limits = { ...cell, maxColumns: 120, maxRows: 30, toolImageMaxRows: 12 }

describe('fitCells', () => {
  test('a picture narrower than the caps keeps one cell per cellWidthPx', () => {
    expect(fitCells({ width: 400, height: 160 }, cell, { columns: 196, rows: 30 })).toEqual({ columns: 50, rows: 10 })
  })

  test('a picture wider than the caps is narrowed to them, keeping the aspect ratio', () => {
    expect(fitCells({ width: 1600, height: 320 }, cell, { columns: 80, rows: 30 })).toEqual({ columns: 80, rows: 8 })
  })

  test('a picture taller than the row cap is shrunk to it, keeping the aspect ratio', () => {
    expect(fitCells({ width: 400, height: 1600 }, cell, { columns: 196, rows: 30 })).toEqual({ columns: 15, rows: 30 })
  })

  test('a picture exactly as tall as the row cap keeps the width it was given', () => {
    expect(fitCells({ width: 400, height: 170 }, cell, { columns: 196, rows: 11 })).toEqual({ columns: 50, rows: 11 })
  })

  test('no side exceeds the 255 cells the kitty protocol can address', () => {
    expect(fitCells({ width: 8000, height: 100 }, cell, { columns: 1000, rows: 1000 }).columns).toBe(255)
  })
})

describe('inline', () => {
  test('a picture that fits legibly is drawn at its natural width', () => {
    expect(inline({ width: 800, height: 200 }, limits, { columns: 200, rows: 50 })).toMatchObject({
      columns: 100,
      rows: 13,
      scale: 1,
    })
  })

  test('a picture max_rows shrinks past legibility grows to the terminal height less six rows', () => {
    expect(inline({ width: 200, height: 1600 }, limits, { columns: 200, rows: 50 })).toMatchObject({
      rows: 44,
      columns: 11,
    })
  })

  test('a picture keeps four columns of the terminal free, and at least one column', () => {
    expect(inline({ width: 1600, height: 400 }, limits, { columns: 60, rows: 50 }).columns).toBe(56)
    expect(inline({ width: 1600, height: 400 }, limits, { columns: 3, rows: 50 }).columns).toBe(1)
  })

  test('a picture max_rows shrinks to exactly the legible scale stays within max_rows', () => {
    expect(inline({ width: 800, height: 800 }, limits, { columns: 200, rows: 50 })).toEqual({
      columns: 60,
      rows: 30,
      scale: 0.6,
    })
  })

  test('a short terminal does not grow the picture past max_rows', () => {
    expect(inline({ width: 200, height: 1600 }, limits, { columns: 200, rows: 20 }).rows).toBe(30)
  })
})

test('thumbnail holds to tool_image_max_rows and never grows', () => {
  expect(thumbnail({ width: 200, height: 1600 }, limits, { columns: 200, rows: 50 }).rows).toBe(12)
})

test('pane keeps a wide picture within the body', () => {
  expect(pane({ width: 1600, height: 100 }, cell, { columns: 100, rows: 60 }).columns).toBe(100)
})

test('pane fills the body it is given, past max_rows', () => {
  expect(pane({ width: 200, height: 800 }, cell, { columns: 100, rows: 60 })).toMatchObject({ columns: 25, rows: 50 })
})

describe('stripWindow', () => {
  test('every item is kept when all fit the room', () => {
    expect(stripWindow([5, 5, 5], 1, 100, 1)).toEqual({ start: 0, end: 3 })
  })

  test('the run grows to both sides of the chosen item until the room is used', () => {
    expect(stripWindow([4, 4, 4, 4, 4, 4, 4], 3, 14, 1)).toEqual({ start: 2, end: 5 })
  })

  test('at the last item the run reaches back as far as the room allows', () => {
    expect(stripWindow([4, 4, 4, 4, 4], 4, 14, 1)).toEqual({ start: 2, end: 5 })
  })

  test('an item too wide to follow stops that side while the other keeps growing', () => {
    expect(stripWindow([2, 2, 4, 20, 2], 2, 12, 1)).toEqual({ start: 0, end: 3 })
  })

  test('the chosen item is kept even when it alone is wider than the room', () => {
    expect(stripWindow([4, 30, 4], 1, 10, 1)).toEqual({ start: 1, end: 2 })
  })
})
