import { expect, test } from 'vitest'

import { type TerminalEnv, iTermVersion, readsFiles } from '../lib/terminal'

const env = (set: Partial<TerminalEnv>): TerminalEnv => ({
  TMUX: '',
  SSH_CONNECTION: '',
  TERM_PROGRAM: '',
  TERM_PROGRAM_VERSION: '',
  LC_TERMINAL: '',
  LC_TERMINAL_VERSION: '',
  ...set,
})

test('a local terminal other than iTerm2 opens files by path', () => {
  expect(readsFiles(env({}))).toBe(true)
  expect(readsFiles(env({ TERM_PROGRAM: 'ghostty', TERM_PROGRAM_VERSION: '1.3.0' }))).toBe(true)
})

test.each<Partial<TerminalEnv>>([
  { TMUX: '/tmp/tmux-1000/default,1,0' },
  { SSH_CONNECTION: '10.0.0.1 5000 10.0.0.2 22' },
  { TERM_PROGRAM: 'iTerm.app' },
  { LC_TERMINAL: 'iTerm2' },
])('with %o, files are not opened by path', (set) => {
  expect(readsFiles(env(set))).toBe(false)
})

test("iTerm2's version is read from either pair of variables, and is 0 when it gives none", () => {
  expect(iTermVersion(env({ TERM_PROGRAM: 'iTerm.app', TERM_PROGRAM_VERSION: '3.7.9' }))).toBe('3.7.9')
  expect(
    iTermVersion(
      env({ TERM_PROGRAM: 'tmux', TERM_PROGRAM_VERSION: '3.7', LC_TERMINAL: 'iTerm2', LC_TERMINAL_VERSION: '3.8.0' }),
    ),
  ).toBe('3.8.0')
  expect(iTermVersion(env({ LC_TERMINAL: 'iTerm2' }))).toBe('0')
  expect(iTermVersion(env({ TERM_PROGRAM: 'ghostty', TERM_PROGRAM_VERSION: '1.3.0' }))).toBeUndefined()
})
