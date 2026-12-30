import type { Config } from '../lib/config'
import { type Block, blocksIn } from '../lib/detect/markdown'
import { type FoundImage, SVG_MIME, imagesIn, readSvgIn, sentFilesIn } from '../lib/detect/tool-output'
import type { Io } from './io'
import type { Memo } from '../lib/memo'
import type { Outcome, Pipeline } from './pipeline/index'
import type { Registry } from './renderers/index'
import { resolveTheme } from './theme'

/** What every hook shares: the options, the renderers they chose, the pipeline, and the files sent so far. */
export type Figures = {
  config: Config
  registry: Registry
  pipeline: Pipeline
  sent: Memo<ToolPicture[]>
  /**
   * The tool_use_ids under each collapsed tool group row drawn so far. A
   * selection in such a row names it by the group's own requestId, which
   * the transcript does not carry.
   */
  groups: Map<string, string[]>
}

export const blocksOf = (figures: Figures, text: string): Block[] => blocksIn(text, figures.registry)

export async function renderBlocks(io: Io, figures: Figures, blocks: Block[]): Promise<Outcome[]> {
  const { config, pipeline } = figures
  const theme = await resolveTheme(io, config.theme)
  return Promise.all(
    blocks.map((block) =>
      pipeline.code(io, {
        lang: block.lang,
        source: block.source,
        theme,
        background: config.background,
        scale: config.scale,
        cellWidthPx: config.cellWidthPx,
      }),
    ),
  )
}

export type ToolCall = { tool_use_id: string; tool: string; output?: unknown }

/** A picture a tool returned or sent: raster bytes, or an SVG's source for the svg renderer. */
export type ToolPicture = { image: FoundImage } | { svg: string }

/**
 * The pictures of a call. A row in fullscreen leaves out the raster images a
 * tool returned when Claude Code draws them there itself; it draws no SVG, and
 * takes no file sent with SendUserFile, whose result holds only its path.
 */
export async function renderImages(
  io: Io,
  figures: Figures,
  call: ToolCall,
  isFullscreenRow = false,
): Promise<Outcome[]> {
  const images = imagesIn(call.output)
  const isDrawnByEngine = images.length > 0 && isFullscreenRow && (await io.hasBuiltinThumbnails())
  const read = readSvgIn(call.tool, call.output)
  const files: ToolPicture[] = [
    ...(isDrawnByEngine ? [] : images.map((image) => ({ image }))),
    ...(read === undefined ? [] : [{ svg: read }]),
    ...(await sentFiles(io, figures, call)),
  ]
  return Promise.all(
    files.map(async (file) =>
      'image' in file
        ? figures.pipeline.image(io, file.image)
        : (await renderBlocks(io, figures, [{ lang: 'svg', source: file.svg }]))[0]!,
    ),
  )
}

// Held per call, not per path: a path sent again after being overwritten
// must not repaint the earlier rows with the new picture.
function sentFiles(io: Io, figures: Figures, call: ToolCall): Promise<ToolPicture[]> {
  const files = sentFilesIn(call.tool, call.output)
  if (files.length === 0) return Promise.resolve([])
  return figures.sent.get(call.tool_use_id, async () => {
    const read = await Promise.all(
      files.map(async ({ path, mime }): Promise<ToolPicture[]> => {
        // Moved, deleted, or over the engine's read limit: the send itself
        // succeeded, so the row stays as the engine draws it.
        try {
          return mime === SVG_MIME
            ? [{ svg: await io.readText(path) }]
            : [{ image: { base64: await io.readBase64(path), mime } }]
        } catch {
          return []
        }
      }),
    )
    return read.flat()
  })
}
