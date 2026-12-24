import { type Figures, type ToolCall, blocksOf, renderBlocks, renderImages } from '../figures'
import type { Io } from '../io'
import type { Viewport } from '../../lib/layout'
import type { Outcome } from '../pipeline/index'
import { type TerminalElements, pictures } from './pictures'
import { fullSize, thumbnailSize } from './placements'

// Each returns the pictures to draw under the engine's own row, or undefined
// to leave the row alone. `drawnByEngine` says Claude Code draws the images in
// tool results itself, so only what it does not draw is left.

export async function replyPictures(io: Io, figures: Figures, el: TerminalElements, text: string, viewport: Viewport) {
  const blocks = blocksOf(figures, text)
  if (blocks.length === 0) return undefined
  const outcomes = await renderBlocks(io, figures, blocks)
  return pictures(
    el,
    outcomes,
    fullSize(figures.config),
    viewport,
    blocks.map((b) => b.lang),
  )
}

export async function toolUsePictures(
  io: Io,
  figures: Figures,
  el: TerminalElements,
  call: ToolCall,
  viewport: Viewport,
  drawnByEngine: boolean,
) {
  if (!figures.config.toolImages) return undefined
  const outcomes = await renderImages(io, figures, call, drawnByEngine)
  if (outcomes.length === 0) return undefined
  return pictures(el, outcomes, fullSize(figures.config), viewport, call.tool)
}

// A collapsed group draws one count line and no ToolUse rows, so its
// pictures are drawn under that line; an expanded one reaches ToolUse.
export async function toolGroupPictures(
  io: Io,
  figures: Figures,
  el: TerminalElements,
  calls: readonly { tool_use_id?: string; tool: string; isRunning: boolean; output?: unknown }[],
  viewport: Viewport,
  drawnByEngine: boolean,
) {
  if (!figures.config.toolImages) return undefined
  const perCall = await Promise.all(
    calls.map((call) =>
      call.tool_use_id === undefined || call.isRunning || call.output === undefined
        ? Promise.resolve([] as Outcome[])
        : renderImages(
            io,
            figures,
            { tool_use_id: call.tool_use_id, tool: call.tool, output: call.output },
            drawnByEngine,
          ),
    ),
  )
  const outcomes = perCall.flat()
  if (outcomes.length === 0) return undefined
  return pictures(el, outcomes, thumbnailSize(figures.config), viewport, 'image')
}
