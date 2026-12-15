import fc from 'fast-check'
import { expect, test } from 'vitest'

import { resolveCss } from '../hooks/svg/css'

type Node = { name: string; attrs: [string, string][]; children: (Node | string)[] } | string

// No parenthesis, so no value reads as a var() or color-mix() for resolveCss to compute.
const text = fc.string({ unit: fc.constantFrom(...'ab z&<>"\'é😀'), minLength: 1, maxLength: 6 })

const element = (depth: number): fc.Arbitrary<Exclude<Node, string>> =>
  fc.record({
    name: fc.constantFrom('g', 'rect', 'text', 'tspan', 'svg:a'),
    attrs: fc.uniqueArray(fc.tuple(fc.constantFrom('id', 'fill', 'x', 'data-a', 'xlink:href'), text), {
      selector: ([name]) => name,
      maxLength: 3,
    }),
    children: depth === 0 ? fc.constant([]) : fc.array(fc.oneof(text, element(depth - 1)), { maxLength: 3 }),
  })

const svg = element(3).map((root) => ({ ...root, name: 'svg' }))

const canonical = (node: Node): string => {
  if (typeof node === 'string') return node.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)
  const attrs = node.attrs
    .map(([n, v]) => ` ${n}="${v.replace(/[&<"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '"': '&quot;' })[c]!)}"`)
    .join('')
  // Adjacent text nodes read back as one.
  const children = node.children.map(canonical).join('')
  return children === '' ? `<${node.name}${attrs}/>` : `<${node.name}${attrs}>${children}</${node.name}>`
}

/** The same document, written with whatever the choices pick wherever XML allows a choice. */
const rewrite = (node: Node, pick: () => number): string => {
  const reference = (c: string) => {
    const code = c.codePointAt(0)!
    return [`&#${code};`, `&#x${code.toString(16)};`, `&#X${code.toString(16).toUpperCase()};`][pick() % 3]!
  }
  const chars = (value: string, special: RegExp) =>
    [...value].map((c) => (special.test(c) || pick() % 4 === 0 ? reference(c) : c)).join('')
  if (typeof node === 'string') {
    return pick() % 4 === 0 ? `<![CDATA[${node}]]>` : chars(node, /[&<]/)
  }
  const space = () => [' ', '\n\t', '  '][pick() % 3]!
  const attrs = node.attrs
    .map(([n, v]) => {
      const quote = pick() % 2 === 0 ? '"' : "'"
      return `${space()}${n}${pick() % 2 ? '' : ' '}=${pick() % 2 ? '' : ' '}${quote}${chars(v, quote === '"' ? /[&<"]/ : /[&<']/)}${quote}`
    })
    .join('')
  const comment = () => (pick() % 3 === 0 ? '<!-- a <b> & c -->' : '')
  const children = node.children.map((child) => comment() + rewrite(child, pick)).join('') + comment()
  const tail = pick() % 2 ? '' : space()
  return children === '' && pick() % 2 === 0
    ? `<${node.name}${attrs}${tail}/>`
    : `<${node.name}${attrs}${tail}>${children}</${node.name}${pick() % 2 ? '' : ' '}>`
}

test('an SVG written any way XML allows comes out in one canonical form', () => {
  fc.assert(
    fc.property(
      svg,
      fc.infiniteStream(fc.nat()),
      fc.constantFrom('', '<?xml version="1.0"?>\n'),
      (root, choices, prolog) => {
        const pick = () => choices.next().value as number
        const doctype = pick() % 2 ? '' : '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN">\n'
        expect(resolveCss(`${prolog}${doctype}<!-- before -->${rewrite(root, pick)}\n`)).toBe(canonical(root))
      },
    ),
  )
})

test('text before or after the root element is dropped, in CDATA too', () => {
  expect(resolveCss('hello <svg/> bye')).toBe('<svg/>')
  expect(resolveCss('<![CDATA[hello]]><svg/>')).toBe('<svg/>')
})

test('an SVG that is not well-formed, or uses XML this code cannot read, is an error naming why', () => {
  const cases: [string, RegExp][] = [
    ['<svg>&nbsp;</svg>', /entity &nbsp;/],
    ['<?xml-stylesheet href="a.css"?><svg/>', /processing instruction <\?xml-stylesheet/],
    ['<?xml version="1.0"?><?pi?><svg/>', /processing instruction <\?pi\?>$/],
    ['<?pi <?xml ?><svg/>', /processing instruction <\?pi <\?xml \?>$/],
    ['<!DOCTYPE svg [<!ENTITY a "b">]><svg/>', /DOCTYPE with an internal subset/],
    ['<svg><g></svg>', /malformed XML at <\/svg>/],
    ['<svg></g>', /malformed XML at <\/g>/],
    ['</svg>', /malformed XML at <\/svg>/],
    ['<svg><g>', /unclosed <g>/],
    ['<svg>', /unclosed <svg>/],
    ['<g/>', /no root <svg>/],
    ['', /no root <svg>/],
    ['text only', /no root <svg>/],
    ['<svg><>', /malformed XML$/],
    ['<svg>< g/></svg>', /malformed XML$/],
    ['<svg a></svg>', /malformed XML in <svg>/],
    ['<svg a=b/>', /malformed XML in <svg>/],
    ['<svg a="b"', /malformed XML in <svg>/],
    ['<svg><!-- open</svg>', /malformed XML$/],
    ['<svg><![CDATA[ open</svg>', /malformed XML$/],
    ['<svg/><?xml', /malformed XML$/],
    ['<svg></svg', /malformed XML$/],
  ]
  for (const [input, error] of cases) expect(() => resolveCss(input), input).toThrow(error)
})
