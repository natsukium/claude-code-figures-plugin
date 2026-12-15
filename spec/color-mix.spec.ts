import fc from 'fast-check'
import { expect, test } from 'vitest'

import { resolveCss } from '../hooks/svg/css'

const fillOf = (fill: string) => {
  const out = resolveCss(`<svg xmlns="http://www.w3.org/2000/svg"><rect fill="${fill}"/></svg>`)
  return /fill="([^"]*)"/.exec(out)![1]!
}

/** The color as color-mix reads it, mixed with nothing else. */
const read = (color: string) => fillOf(`color-mix(in srgb, ${color} 100%, black 0%)`)

const rgba = (r: number, g: number, b: number, a = 1) =>
  a === 0 ? `rgba(0,0,0,0)` : `rgba(${r},${g},${b},${+a.toFixed(4)})`

const byte = fc.integer({ min: 0, max: 255 })
const hex = (n: number) => n.toString(16).padStart(2, '0')

test('a color spelled as hex, rgb() or rgba(), with commas or spaces, reads as the same color', () => {
  fc.assert(
    fc.property(byte, byte, byte, byte, (r, g, b, a) => {
      const alpha = a / 255
      const expected = rgba(r, g, b, alpha)
      for (const spelling of [
        `#${hex(r)}${hex(g)}${hex(b)}${hex(a)}`,
        `#${hex(r)}${hex(g)}${hex(b)}${hex(a)}`.toUpperCase(),
        `rgba(${r}, ${g}, ${b}, ${alpha})`,
        `rgb(${r} ${g} ${b} / ${alpha})`,
        `RGBA(${r},${g},${b},${a / 2.55}%)`,
      ]) {
        expect(read(spelling), spelling).toBe(expected)
      }
      expect(read(`#${hex(r)}${hex(g)}${hex(b)}`)).toBe(rgba(r, g, b))
      expect(read(`rgb( ${r}, ${g}, ${b} )`)).toBe(rgba(r, g, b))
      expect(read(`rgb(${r}  ${g}\t${b})`)).toBe(rgba(r, g, b))
    }),
  )
})

test('a hex color of three or four digits doubles each digit', () => {
  fc.assert(
    fc.property(fc.array(fc.integer({ min: 0, max: 15 }), { minLength: 4, maxLength: 4 }), ([r, g, b, a]) => {
      const digits = [r!, g!, b!, a!].map((d) => d.toString(16))
      const doubled = (d: number) => d * 17
      expect(read(`#${digits.slice(0, 3).join('')}`)).toBe(rgba(doubled(r!), doubled(g!), doubled(b!)))
      expect(read(`#${digits.join('')}`)).toBe(rgba(doubled(r!), doubled(g!), doubled(b!), doubled(a!) / 255))
    }),
  )
})

test('rgb() channels take percentages and exponents, and clamp to the range', () => {
  expect(read('rgb(100% 50% 0%)')).toBe(rgba(255, 128, 0))
  expect(read('rgb(1e2 .5e1 +3)')).toBe(rgba(100, 5, 3))
  expect(read('rgb(.75e2 0.0001e+06 1E1)')).toBe(rgba(75, 100, 10))
  expect(read('rgb(300, -5, 0, 2)')).toBe(rgba(255, 0, 0))
})

test('named colors read as their CSS values, and transparent as no color at all', () => {
  // One name from each run of the table, so a run lost or misspelled shows.
  const named: Record<string, string> = {
    aliceblue: '#f0f8ff',
    bisque: '#ffe4c4',
    burlywood: '#deb887',
    cornsilk: '#fff8dc',
    darkgoldenrod: '#b8860b',
    darkmagenta: '#8b008b',
    darkseagreen: '#8fbc8f',
    darkviolet: '#9400d3',
    firebrick: '#b22222',
    gold: '#ffd700',
    hotpink: '#ff69b4',
    lavenderblush: '#fff0f5',
    lightcyan: '#e0ffff',
    lightpink: '#ffb6c1',
    lightslategrey: '#778899',
    magenta: '#ff00ff',
    mediumpurple: '#9370db',
    mediumturquoise: '#48d1cc',
    midnightblue: '#191970',
    navajowhite: '#ffdead',
    orangered: '#ff4500',
    palevioletred: '#db7093',
    powderblue: '#b0e0e6',
    salmon: '#fa8072',
    silver: '#c0c0c0',
    springgreen: '#00ff7f',
    turquoise: '#40e0d0',
    yellowgreen: '#9acd32',
  }
  for (const [name, value] of Object.entries(named)) expect(read(name), name).toBe(read(value))
  expect(read('RebeccaPurple')).toBe(rgba(0x66, 0x33, 0x99))
  expect(read('transparent')).toBe(rgba(0, 0, 0, 0))
})

test('a color color-mix cannot read is an error naming it, not a guess', () => {
  for (const color of [
    'notacolor',
    'f0f8ff',
    '#ff',
    '#fffff',
    '#fffffffff',
    '#ggg',
    'x#fff',
    '#fff x',
    'rgb(1, 2)',
    'rgb(1, 2, 3, 4, 5)',
    'rgb(1, 2, 3) x',
    'x rgb(1, 2, 3)',
    'rgbx(1, 2, 3)',
    'rgb(a, b, c)',
    'rgb(1px, 2, 3)',
    'rgb(x1, 2, 3)',
  ]) {
    expect(() => read(color), color).toThrow(/^unsupported SVG: color/)
  }
})

test('color-mix of none or currentColor cannot be computed', () => {
  for (const color of ['none', 'currentColor']) {
    expect(() => fillOf(`color-mix(in srgb, ${color}, red)`), color).toThrow(
      `cannot compute color-mix(in srgb, ${color}, red)`,
    )
    expect(() => fillOf(`color-mix(in srgb, red, ${color})`), color).toThrow(/^cannot compute/)
  }
})

type Opaque = { r: number; g: number; b: number; css: string }
const opaque: fc.Arbitrary<Opaque> = fc
  .tuple(byte, byte, byte)
  .map(([r, g, b]) => ({ r, g, b, css: `#${hex(r)}${hex(g)}${hex(b)}` }))
const share = fc.integer({ min: 0, max: 100 })

/**
 * The mix of two opaque colors, `p` percent of the first, channel by channel;
 * a channel halfway between two bytes may round either way.
 */
const expectMix = (fill: string, a: Opaque, b: Opaque, p: number) => {
  const [r, g, blue, alpha] = /^rgba\((.*)\)$/.exec(fill)![1]!.split(',').map(Number)
  const mixed = (x: number, y: number) => x * (p / 100) + y * (1 - p / 100)
  const off = [r! - mixed(a.r, b.r), g! - mixed(a.g, b.g), blue! - mixed(a.b, b.b)]
  expect(Math.max(...off.map(Math.abs)), fill).toBeLessThanOrEqual(0.5 + 1e-9)
  expect(alpha).toBe(1)
}

test('two opaque colors mix channel by channel in proportion to their shares', () => {
  fc.assert(
    fc.property(opaque, opaque, share, (a, b, p) => {
      expectMix(fillOf(`color-mix(in srgb, ${a.css} ${p}%, ${b.css} ${100 - p}%)`), a, b, p)
    }),
  )
})

test('a share given for either color, or for neither, leaves the other the rest', () => {
  fc.assert(
    fc.property(opaque, opaque, share, (a, b, p) => {
      expectMix(fillOf(`color-mix(in srgb, ${a.css} ${p}%, ${b.css})`), a, b, p)
      expectMix(fillOf(`color-mix(in srgb, ${a.css}, ${b.css} ${100 - p}%)`), a, b, p)
      expectMix(fillOf(`color-mix(in srgb, ${b.css} ${100 - p}%, ${a.css} ${p}%)`), a, b, p)
      expectMix(fillOf(`color-mix(in srgb, ${a.css}, ${b.css})`), a, b, 50)
    }),
  )
})

test('shares short of 100% thin the mix, and shares over it are scaled down', () => {
  expect(fillOf('color-mix(in srgb, #ff0000 20%, #0000ff 20%)')).toBe(rgba(128, 0, 128, 0.4))
  expect(fillOf('color-mix(in srgb, #ff0000 150%, #0000ff 50%)')).toBe(rgba(191, 0, 64))
  expect(() => fillOf('color-mix(in srgb, #ff0000 0%, #0000ff 0%)')).toThrow()
})

test('translucent colors mix premultiplied, so a clear one lends no hue', () => {
  expect(fillOf('color-mix(in srgb, transparent, #0000ff)')).toBe(rgba(0, 0, 255, 0.5))
  expect(fillOf('color-mix(in srgb, rgba(255, 0, 0, 0.5) 50%, #0000ff)')).toBe(rgba(85, 0, 170, 0.75))
  expect(fillOf('color-mix(in srgb, #ff0000, rgba(0, 0, 255, 0.5))')).toBe(rgba(170, 0, 85, 0.75))
})

test('color-mix in a color space other than srgb, or with other than two colors, is an error', () => {
  for (const value of [
    'color-mix(in oklab, red, blue)',
    'color-mix(in srgb, red)',
    'color-mix(in srgb, red, blue, green)',
  ]) {
    expect(() => fillOf(value), value).toThrow(/cannot compute/)
  }
  expect(() => fillOf('url(#a) color-mix(in oklab, red, blue) x')).toThrow(
    /^cannot compute color-mix\(in oklab, red, blue\)$/,
  )
})

test('shares may have decimals, and the arguments spaces around them', () => {
  expect(fillOf('color-mix( In sRGB , #ff0000 12.75% , #0000ff )')).toBe(
    fillOf('color-mix(in srgb,#ff0000 12.75%,#0000ff)'),
  )
  expect(fillOf('color-mix(in srgb, #ffffff 12.25%, #000000)')).toBe(rgba(31, 31, 31))
})

test('a color-mix nested in another, or beside other text, is computed in place', () => {
  expect(fillOf('color-mix(in srgb, color-mix(in srgb, #ff0000 50%, #0000ff) 50%, #00ff00)')).toBe(rgba(64, 128, 64))
  expect(fillOf('url(#a) color-mix(in srgb, #000000, #ffffff)')).toBe(`url(#a) ${rgba(128, 128, 128)}`)
})
