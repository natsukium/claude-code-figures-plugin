import { expect, test } from 'vitest'

import { type ThumbnailEnv, hasBuiltinThumbnails as decide } from '../lib/builtin-thumbnails'
import type { TerminalEnv } from '../lib/terminal'

const KITTY: TerminalEnv = {
  TMUX: '',
  SSH_CONNECTION: '',
  TERM_PROGRAM: '',
  TERM_PROGRAM_VERSION: '',
  LC_TERMINAL: '',
  LC_TERMINAL_VERSION: '',
}

const hasBuiltinThumbnails = (version: string, env: ThumbnailEnv, terminal: Partial<TerminalEnv> = {}) =>
  decide(version, env, { ...KITTY, ...terminal })

test.each([
  ['2.1.345', false],
  ['2.1.346', true],
  ['2.1.358', true],
  ['2.0.999', false],
  ['2.2.0', true],
  ['3.0.0', true],
  ['2.1.346-dev.20261201.t101500.sha1a2b3c4', true],
])('Claude Code %s has its own thumbnails: %s', (version, expected) => {
  expect(hasBuiltinThumbnails(version, {})).toBe(expected)
})

test.each([
  'DISABLE_TELEMETRY',
  'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC',
  'DO_NOT_TRACK',
  'CLAUDE_CODE_DISABLE_FEATURE_FLAGS',
  'DISABLE_GROWTHBOOK',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_MANTLE',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'CLAUDE_CODE_USE_ANTHROPIC_AWS',
  'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD',
] as const)('%s=1 leaves Claude Code without its thumbnails, unless they are asked for', (name) => {
  expect(hasBuiltinThumbnails('2.1.358', { [name]: '1' })).toBe(false)
  expect(hasBuiltinThumbnails('2.1.358', { [name]: '1', CLAUDE_CODE_IMAGE_THUMBNAILS: '1' })).toBe(true)
})

test('0 opts out of telemetry through DISABLE_TELEMETRY but not through DO_NOT_TRACK', () => {
  expect(hasBuiltinThumbnails('2.1.358', { DISABLE_TELEMETRY: '0' })).toBe(false)
  expect(hasBuiltinThumbnails('2.1.358', { DO_NOT_TRACK: '0' })).toBe(true)
})

test.each(['0', 'false'])('CLAUDE_CODE_IMAGE_THUMBNAILS=%s turns them off', (value) => {
  expect(hasBuiltinThumbnails('2.1.358', { CLAUDE_CODE_IMAGE_THUMBNAILS: value })).toBe(false)
})

test('a provider that a host platform manages keeps the thumbnails, unless telemetry is off', () => {
  const managed = { CLAUDE_CODE_USE_BEDROCK: '1', CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: '1' }
  expect(hasBuiltinThumbnails('2.1.358', managed)).toBe(true)
  expect(hasBuiltinThumbnails('2.1.358', { ...managed, CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: '0' })).toBe(false)
  expect(hasBuiltinThumbnails('2.1.358', { ...managed, DISABLE_TELEMETRY: '1' })).toBe(false)
})

test('a CLAUDE_CODE_IMAGE_THUMBNAILS that is neither on nor off counts as unset', () => {
  expect(hasBuiltinThumbnails('2.1.358', { CLAUDE_CODE_IMAGE_THUMBNAILS: 'foo' })).toBe(true)
  expect(hasBuiltinThumbnails('2.1.358', { CLAUDE_CODE_IMAGE_THUMBNAILS: 'foo', DO_NOT_TRACK: '1' })).toBe(false)
})

test('an empty CLAUDE_CODE_IMAGE_THUMBNAILS counts as unset', () => {
  expect(hasBuiltinThumbnails('2.1.358', { CLAUDE_CODE_IMAGE_THUMBNAILS: '' })).toBe(true)
})

test('CLAUDE_CODE_IMAGE_THUMBNAILS=1 does not bring them to a version that lacks them', () => {
  expect(hasBuiltinThumbnails('2.1.345', { CLAUDE_CODE_IMAGE_THUMBNAILS: '1' })).toBe(false)
})

test.each([
  ['2.1.354', '3.7.9', '', true],
  ['2.1.354', '3.10.0', '', true],
  ['2.1.354', '3.7.8', '', false],
  ['2.1.353', '3.7.9', '', false],
  ['2.1.354', '3.7.9', '/tmp/tmux-1000/default,1,0', false],
])('Claude Code %s in iTerm2 %s with TMUX=%j has its own thumbnails: %s', (version, iTerm, tmux, expected) => {
  const terminal = { LC_TERMINAL: 'iTerm2', LC_TERMINAL_VERSION: iTerm, TMUX: tmux }
  expect(hasBuiltinThumbnails(version, {}, terminal)).toBe(expected)
  expect(hasBuiltinThumbnails(version, { CLAUDE_CODE_IMAGE_THUMBNAILS: '1' }, terminal)).toBe(expected)
})
