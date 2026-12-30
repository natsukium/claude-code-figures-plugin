import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren } from 'claude-code'

import { type ThumbnailEnv, hasBuiltinThumbnails } from '../lib/builtin-thumbnails'
import { parseConfig } from '../lib/config'
import type { Figures } from './figures'
import type { Io } from './io'
import { Memo } from '../lib/memo'
import { type TerminalEnv, readsFiles } from '../lib/terminal'
import { cacheDir, expire } from './pipeline/cache'
import { Pipeline } from './pipeline/index'
import { createRegistry } from './renderers/index'
import { replyPictures, toolGroupPictures, toolUsePictures } from './ui/inline'
import { PANE, drawPane, gallery, selectedIn } from './ui/pane'
import { type TerminalElements, type pictures, viewportOf } from './ui/pictures'

const selected = atom({ plugin: 'figures', key: 'selected' } as const, null)
// Read by the pane so that each /figures redraws it: the engine does not track
// the transcript the gallery comes from, and $.ui.invalidate("ui.render")
// would redraw every transcript row this plugin draws as well.
const opened = atom({ plugin: 'figures', key: 'opened' } as const, 0)

// Kept with the conversation, so a resumed or forked session reopens the pane
// on the picture it was left at; a rewind past it is clamped by the pane.
const choose = ($: EngineInterface, index: number) => update($, selected, () => index, { lasts: 'transcript' })

// The engine refuses a computed name in $.env.get, so each is spelled out.
async function thumbnailEnv($: EngineInterface): Promise<Required<ThumbnailEnv>> {
  return {
    CLAUDE_CODE_IMAGE_THUMBNAILS: (await $.env.get('CLAUDE_CODE_IMAGE_THUMBNAILS')) ?? '',
    DISABLE_TELEMETRY: (await $.env.get('DISABLE_TELEMETRY')) ?? '',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: (await $.env.get('CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC')) ?? '',
    DO_NOT_TRACK: (await $.env.get('DO_NOT_TRACK')) ?? '',
    CLAUDE_CODE_DISABLE_FEATURE_FLAGS: (await $.env.get('CLAUDE_CODE_DISABLE_FEATURE_FLAGS')) ?? '',
    DISABLE_GROWTHBOOK: (await $.env.get('DISABLE_GROWTHBOOK')) ?? '',
    CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST: (await $.env.get('CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST')) ?? '',
    CLAUDE_CODE_USE_BEDROCK: (await $.env.get('CLAUDE_CODE_USE_BEDROCK')) ?? '',
    CLAUDE_CODE_USE_MANTLE: (await $.env.get('CLAUDE_CODE_USE_MANTLE')) ?? '',
    CLAUDE_CODE_USE_VERTEX: (await $.env.get('CLAUDE_CODE_USE_VERTEX')) ?? '',
    CLAUDE_CODE_USE_FOUNDRY: (await $.env.get('CLAUDE_CODE_USE_FOUNDRY')) ?? '',
    CLAUDE_CODE_USE_ANTHROPIC_AWS: (await $.env.get('CLAUDE_CODE_USE_ANTHROPIC_AWS')) ?? '',
    CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD: (await $.env.get('CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD')) ?? '',
  }
}

async function terminalEnv($: EngineInterface): Promise<TerminalEnv> {
  return {
    TMUX: (await $.env.get('TMUX')) ?? '',
    SSH_CONNECTION: (await $.env.get('SSH_CONNECTION')) ?? '',
    TERM_PROGRAM: (await $.env.get('TERM_PROGRAM')) ?? '',
    TERM_PROGRAM_VERSION: (await $.env.get('TERM_PROGRAM_VERSION')) ?? '',
    LC_TERMINAL: (await $.env.get('LC_TERMINAL')) ?? '',
    LC_TERMINAL_VERSION: (await $.env.get('LC_TERMINAL_VERSION')) ?? '',
  }
}

function ioOf($: EngineInterface, signal: AbortSignal): Io {
  return {
    run: (argv, init) => $.process.run(argv, init),
    exists: (path) => $.fs.exists(path),
    readText: (path) => $.fs.read(path),
    readBase64: async (path, length) =>
      (await $.fs.read(path, length === undefined ? { as: 'bytes' } : { as: 'bytes', length })).base64,
    fileSize: async (path) => ((await $.fs.exists(path)) ? (await $.fs.stat(path)).size : undefined),
    write: (path, text) => $.fs.write(path, text),
    tmpdir: () => $.env.get('TMPDIR'),
    cellPixels: async () => (await $.state.get({ plugin: 'engine', key: 'cellPixels' })).value,
    hasBuiltinThumbnails: async () =>
      hasBuiltinThumbnails((await $.session.version()).version, await thumbnailEnv($), await terminalEnv($)),
    terminalReadsFiles: async () => readsFiles(await terminalEnv($)),
    colorfgbg: () => $.env.get('COLORFGBG'),
    claudeTheme: async () => (await $.config.list()).find((row) => row.key === 'theme')?.value,
    messages: () => $.session.messages(),
    toast: (text) => $.ui.toast(text),
    pluginRoot: $.plugin.root,
    signal,
  }
}

export const register: Register = (on, options) => {
  const config = parseConfig(options)
  const registry = createRegistry(config.renderers)
  const figures: Figures = { config, registry, pipeline: new Pipeline(registry), sent: new Memo(), groups: new Map() }

  on('session.start', async ($, e, next) => {
    const io = ioOf($, next.signal)
    await expire(io, await cacheDir(io))
    await $.command.register({ name: PANE, description: 'Browse the diagrams and images drawn in this session' })
    if (registry.unknown.length > 0) {
      $.ui.toast(`figures: unknown renderer ${registry.unknown.join(', ')} in the renderers option`)
    }
    return next(e)
  })

  on('command.run', { command: PANE }, async ($, _e, next) => {
    const selection = await $.ui.selection()
    const index = selection && selectedIn(await gallery(ioOf($, next.signal), figures), selection, figures.groups)
    if (index !== undefined) await choose($, index)
    await update($, opened, (n) => n + 1)
    // The pane is where a picture too small inline is enlarged, so it asks for
    // all the height the layout can spare rather than max_rows, and in
    // fullscreen the whole window.
    await $.ui.open({ id: PANE, title: 'Figures', focus: true, closeOnEscape: true, rows: 255, placement: 'full' })
    return { text: 'Figures pane opened: p/n move, o opens in the system viewer.' }
  })

  // Only the person's own prompt dismisses it; a notification or peer
  // delivery is not the person moving on.
  on('prompt.submit', async ($, e, next) => {
    if (e.origin.kind === 'composer' || e.origin.kind === 'bridge') await $.ui.close({ id: PANE })
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)
    await read($, opened)
    const selection = { index: await read($, selected), set: (index: number) => choose($, index) }
    return drawPane(ioOf($, next.signal), figures, $.ui.resolve(e), e.props, viewportOf(e), selection)
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)
    const el = $.ui.resolve(e)
    return under(el, () => next(e), await replyPictures(ioOf($, next.signal), figures, el, e.props.text, viewportOf(e)))
  })

  // SendUserFile's ToolUse row draws nothing of its own, so a picture hung
  // under it lands above the attachment line its ToolResult draws.
  on('ui.render', { component: 'ToolResult' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.tool !== 'SendUserFile' || e.props.isErrored) return next(e)
    const el = $.ui.resolve(e)
    return under(el, () => next(e), await toolUsePictures(ioOf($, next.signal), figures, el, e.props, viewportOf(e)))
  })

  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.isRunning || e.props.output === undefined) return next(e)
    if (e.props.tool === 'SendUserFile') return next(e)
    const el = $.ui.resolve(e)
    return under(el, () => next(e), await toolUsePictures(ioOf($, next.signal), figures, el, e.props, viewportOf(e)))
  })

  on('ui.render', { component: 'ToolGroup' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.isExpanded) return next(e)
    if (e.requestId !== undefined) {
      figures.groups.set(
        e.requestId,
        e.props.calls.flatMap((call) => (call.tool_use_id === undefined ? [] : [call.tool_use_id])),
      )
    }
    const el = $.ui.resolve(e)
    return under(
      el,
      () => next(e),
      await toolGroupPictures(ioOf($, next.signal), figures, el, e.props.calls, viewportOf(e)),
    )
  })
}

async function under<Row extends RenderChildren>(
  { Box }: TerminalElements,
  row: () => Promise<Row>,
  drawn: Awaited<ReturnType<typeof pictures>> | undefined,
) {
  if (drawn === undefined) return row()
  return (
    <Box flexDirection="column">
      {await row()}
      {drawn}
    </Box>
  )
}
