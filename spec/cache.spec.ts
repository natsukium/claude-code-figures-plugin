import fc from 'fast-check'
import { expect, test } from 'vitest'

import type { Io } from '../hooks/io'

import { cacheDir, cacheKey, expire } from '../hooks/pipeline/cache'
import { pngSize } from '../hooks/pipeline/png'

test('cacheKey is the SHA-256 of the canonical JSON', () => {
  // sha256('"abc"')
  expect(cacheKey('abc')).toBe('6cc43f858fbb763301637b5af970e2a46b46f461f27e5a0f41e009c59b827b25')
})

test('cacheKey ignores the order a request was built in', () => {
  expect(cacheKey({ a: 1, b: { c: 2, d: 3 } })).toBe(cacheKey({ b: { d: 3, c: 2 }, a: 1 }))
})

test('cacheKey encodes non-ASCII sources as UTF-8', () => {
  // sha256('"日本"')
  expect(cacheKey('日本')).toBe('ac3da3e9f3bcd6e9b9ee193f0e443867ef7c17e6faf5799a56541c2c7d3eff57')
})

test('pngSize reads the width and height from the IHDR chunk', () => {
  expect(pngSize('iVBORw0KGgoAAAANSUhEUgAABkAAAAGQCAYAAAAAAAAA')).toEqual({ width: 1600, height: 400 })
})

test('cacheKey sorts the keys of nested objects but keeps arrays in order', () => {
  fc.assert(
    fc.property(
      fc.dictionary(fc.string(), fc.oneof(fc.integer(), fc.constant(null), fc.array(fc.integer()))),
      (record) => {
        const entries = Object.entries(record)
        const reversed = Object.fromEntries([...entries].reverse())
        expect(cacheKey({ a: [record, 1] })).toBe(cacheKey({ a: [reversed, 1] }))
      },
    ),
  )
  expect(cacheKey([1, 2])).not.toBe(cacheKey([2, 1]))
  expect(cacheKey({ a: [1] })).not.toBe(cacheKey({ a: { 0: 1 } }))
})

test('the cache lives in the temporary directory, which is /tmp where none is set', async () => {
  const at = (tmpdir: string | undefined) => cacheDir({ tmpdir: async () => tmpdir } as Io)
  expect(await at('/var/folders/x/T/')).toBe('/var/folders/x/T/claude-figures')
  expect(await at('/var/tmp')).toBe('/var/tmp/claude-figures')
  expect(await at(undefined)).toBe('/tmp/claude-figures')
})

test('expire deletes pictures and leftover img- files untouched for the given days, and ignores a failing find', async () => {
  const runs: [string[], unknown][] = []
  const io = { run: async (argv: string[], init: unknown) => (runs.push([argv, init]), Promise.reject(new Error('x'))) }

  await expire(io as unknown as Io, '/tmp/claude-figures', 3)

  expect(runs).toEqual([
    [
      [
        'find',
        '/tmp/claude-figures',
        '-type',
        'f',
        '(',
        '-name',
        '*.png',
        '-o',
        '-name',
        'img-*',
        ')',
        '-mtime',
        '+3',
        '-delete',
      ],
      { stdin: '', timeoutMs: 10_000 },
    ],
  ])
  await expire(io as unknown as Io, '/d')
  expect(runs[1]![0]).toContain('+7')
})
