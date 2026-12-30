import { type TerminalEnv, iTermVersion } from './terminal'

const FIRST_VERSION = [2, 1, 346] as const
// In iTerm2 they came later, and only outside tmux.
const FIRST_VERSION_IN_ITERM = [2, 1, 354] as const
const FIRST_ITERM = [3, 7, 9] as const

const isOn = (value: string | undefined) => /^(1|true|yes|on)$/i.test(value?.trim() ?? '')
const isOff = (value: string | undefined) => /^(0|false|no|off)$/i.test(value?.trim() ?? '')

// Claude Code's own thumbnails are behind a feature flag, which it does not
// fetch with any of these set, nor on a third-party provider unless a host
// platform manages the provider.
const FLAGS_OFF_WHEN_SET = ['DISABLE_TELEMETRY', 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'] as const
const FLAGS_OFF_WHEN_ON = ['DO_NOT_TRACK', 'CLAUDE_CODE_DISABLE_FEATURE_FLAGS', 'DISABLE_GROWTHBOOK'] as const
const PROVIDERS = [
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_MANTLE',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'CLAUDE_CODE_USE_ANTHROPIC_AWS',
  'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD',
] as const

export type ThumbnailEnv = Partial<
  Record<
    | 'CLAUDE_CODE_IMAGE_THUMBNAILS'
    | 'CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST'
    | (typeof PROVIDERS)[number]
    | (typeof FLAGS_OFF_WHEN_SET)[number]
    | (typeof FLAGS_OFF_WHEN_ON)[number],
    string
  >
>

function isAtLeast(version: string, minimum: readonly number[]): boolean {
  const parts = version.split(/[.-]/).map(Number)
  for (const [i, least] of minimum.entries()) {
    const part = parts[i] ?? 0
    if (part !== least) return part > least
  }
  return true
}

/**
 * Whether Claude Code draws a thumbnail of its own under a tool row in
 * fullscreen. The engine does not say, so this follows the settings that
 * decide it; CLAUDE_CODE_IMAGE_THUMBNAILS overrides them there and here alike.
 */
export function hasBuiltinThumbnails(version: string, env: ThumbnailEnv, terminal: TerminalEnv): boolean {
  const iTerm = iTermVersion(terminal)
  if (iTerm === undefined) {
    if (!isAtLeast(version, FIRST_VERSION)) return false
  } else if (terminal.TMUX || !isAtLeast(version, FIRST_VERSION_IN_ITERM) || !isAtLeast(iTerm, FIRST_ITERM)) {
    return false
  }
  if (isOn(env.CLAUDE_CODE_IMAGE_THUMBNAILS)) return true
  if (isOff(env.CLAUDE_CODE_IMAGE_THUMBNAILS)) return false
  if (!isOn(env.CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST) && PROVIDERS.some((name) => isOn(env[name]))) return false
  return !FLAGS_OFF_WHEN_SET.some((name) => env[name]) && !FLAGS_OFF_WHEN_ON.some((name) => isOn(env[name]))
}
