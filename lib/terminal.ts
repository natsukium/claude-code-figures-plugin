export type TerminalEnv = {
  TMUX: string
  SSH_CONNECTION: string
  TERM_PROGRAM: string
  TERM_PROGRAM_VERSION: string
  LC_TERMINAL: string
  LC_TERMINAL_VERSION: string
}

// iTerm2 sets LC_TERMINAL as well because, unlike TERM_PROGRAM, it survives ssh
// and tmux.
const isITerm = (env: TerminalEnv) => env.TERM_PROGRAM === 'iTerm.app' || env.LC_TERMINAL === 'iTerm2'

/** iTerm2's version, or undefined in another terminal. */
export const iTermVersion = (env: TerminalEnv): string | undefined =>
  isITerm(env) ? env.LC_TERMINAL_VERSION || env.TERM_PROGRAM_VERSION || '0' : undefined

/**
 * Whether the terminal can open a picture by its path. Where it cannot, the
 * engine draws the alt text, or the terminal an empty box, without an error.
 */
export const readsFiles = (env: TerminalEnv): boolean => !env.TMUX && !env.SSH_CONNECTION && !isITerm(env)
