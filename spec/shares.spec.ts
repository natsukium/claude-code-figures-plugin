import fc from 'fast-check'
import { expect, test } from 'vitest'

import { shares } from '../lib/shares'

test('items that fit together each get all they ask for, however uneven', () => {
  expect(shares([1300, 1], 2000)).toEqual([1300, 1])
})

test('what small items leave goes to the larger ones, which split it evenly', () => {
  expect(shares([5000, 100, 3000], 2100)).toEqual([1000, 100, 1000])
})

test('the shares never exceed the budget, nor any item its size', () => {
  fc.assert(
    fc.property(fc.array(fc.nat(10_000), { maxLength: 12 }), fc.nat(20_000), (sizes, budget) => {
      const got = shares(sizes, budget)
      expect(got.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(budget)
      got.forEach((share, i) => expect(share).toBeLessThanOrEqual(sizes[i]!))
    }),
  )
})
