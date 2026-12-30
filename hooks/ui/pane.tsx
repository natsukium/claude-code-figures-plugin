import type { Elements } from 'claude-code'

import type { GalleryItem } from '../../types'
import { type Config, withCellPixels } from '../../lib/config'
import { type Figures, blocksOf, renderBlocks, renderImages } from '../figures'
import type { Io } from '../io'
import { LEGIBLE_SCALE, pane, stripWindow, type Viewport } from '../../lib/layout'
import { MissingCommand, execWith } from '../pipeline/exec'
import type { Outcome } from '../pipeline/index'
import { fullSize, thumbnailSize } from './placements'
import { TREE_BYTES, sourcesOf } from './sources'

export const PANE = 'figures'
const GALLERY_SIZE = 30
const THUMB = { columns: 20, rows: 4 }
// A thumbnail and its number under it, below one blank row.
const STRIP_ROWS = THUMB.rows + 2
// Under this many rows the picture itself matters more than the strip.
const MIN_PICTURE_ROWS = 8

/** The pane's chosen picture, held in $.state by register.tsx. */
export type Selection = { index: number | null; set(index: number): void }

export type PaneProps = {
  bodyColumns: number
  placement: string
  scroll: { bodyRows: number }
}

// Render hooks may not write state, so the gallery is rebuilt from the
// transcript; the memos make that a lookup for anything drawn.
export async function gallery(io: Io, figures: Figures): Promise<GalleryItem[]> {
  const items = (
    outcomes: Outcome[],
    kind: GalleryItem['kind'],
    label: (i: number) => string,
    origin: (i: number) => GalleryItem['origin'],
  ): GalleryItem[] =>
    outcomes.flatMap((outcome, i) =>
      'path' in outcome
        ? [
            {
              path: outcome.path,
              width: outcome.width,
              height: outcome.height,
              label: label(i),
              kind,
              origin: origin(i),
            },
          ]
        : [],
    )
  const perMessage = await Promise.all(
    (await io.messages()).map(async (message) => {
      if (message.role !== 'assistant') return []
      const blocks = blocksOf(figures, message.text)
      const diagrams =
        blocks.length > 0
          ? items(
              await renderBlocks(io, figures, blocks),
              'diagram',
              (i) => blocks[i]?.lang ?? 'diagram',
              (i) => ({ source: blocks[i]?.source ?? '' }),
            )
          : []
      if (!figures.config.toolImages) return diagrams
      const tools = await Promise.all(
        message.toolUses
          .filter((use) => use.result !== undefined && !use.isError)
          .map(async (use) =>
            items(
              await renderImages(io, figures, { tool_use_id: use.tool_use_id, tool: use.tool, output: use.result }),
              'tool',
              () => use.tool,
              () => ({ toolUseId: use.tool_use_id }),
            ),
          ),
      )
      return [...diagrams, ...tools.flat()]
    }),
  )
  const seen = new Set<string>()
  return perMessage
    .flat()
    .filter((item) => !seen.has(item.path) && seen.add(item.path))
    .slice(-GALLERY_SIZE)
}

const squeeze = (text: string) => text.replace(/\s+/g, ' ').trim()

/**
 * The newest picture a mouse selection points at: a tool image by the row the
 * selection lies in, a diagram by source text selected within its block.
 */
export function selectedIn(
  list: GalleryItem[],
  selection: { text: string; requestId?: string },
  groups: ReadonlyMap<string, readonly string[]>,
): number | undefined {
  const text = squeeze(selection.text)
  const row = selection.requestId
  const calls = row === undefined ? [] : (groups.get(row) ?? [row])
  const index = list.findLastIndex(({ origin }) =>
    'toolUseId' in origin ? calls.includes(origin.toolUseId) : text !== '' && squeeze(origin.source).includes(text),
  )
  return index === -1 ? undefined : index
}

async function openExternally(io: Io, path: string): Promise<void> {
  const exec = execWith(io)
  for (const opener of ['open', 'xdg-open']) {
    try {
      await exec([opener, path])
      return
    } catch (error) {
      if (!(error instanceof MissingCommand)) throw error
    }
  }
  io.toast('Neither open nor xdg-open is on PATH')
}

type PaneElements = Pick<Elements['terminal'], 'Box' | 'Button' | 'Image' | 'Text'>

export async function drawPane(
  io: Io,
  figures: Figures,
  { Box, Button, Image, Text }: PaneElements,
  props: PaneProps,
  viewport: Viewport,
  selection: Selection,
) {
  const list = await gallery(io, figures)
  if (list.length === 0) return <Text dimColor>No diagrams or images in this session yet.</Text>
  const config = withCellPixels(figures.config, await io.cellPixels())

  // Opened without a choice, the pane shows the newest picture the
  // transcript could not draw legibly, which is what /figures is for.
  const illegible = list.findLastIndex(
    (item) =>
      (item.kind === 'tool' ? thumbnailSize(config) : fullSize(config)).fit(item, viewport).scale < LEGIBLE_SCALE,
  )
  const fallback = illegible === -1 ? list.length - 1 : illegible
  const index = selection.index === null ? fallback : Math.min(Math.max(selection.index, 0), list.length - 1)
  const item = list[index]!

  // An inline pane grows to its content, so its bodyRows is the height drawn
  // last rather than room to fill, and the layout clips what does not fit.
  // A dock's or a full seat's is fixed; inline, the prompt and its chrome
  // (about 14 rows with the frame) stay below. One row goes to the header.
  const bodyRows =
    props.placement === 'inline' ? Math.max(4, viewport.rows - 14) : Math.max(1, props.scroll.bodyRows - 1)
  const hasStrip = list.length > 1 && bodyRows - STRIP_ROWS >= MIN_PICTURE_ROWS
  const { columns, rows } = pane(item, config, {
    columns: props.bodyColumns,
    rows: hasStrip ? bodyRows - STRIP_ROWS : bodyRows,
  })
  // The strip's thumbnails are small, so the picture itself gets most of what
  // one tree may hold.
  const forStrip = hasStrip ? TREE_BYTES / 4 : 0
  const [sent] = await sourcesOf(io, [{ path: item.path, columns }], config.cellWidthPx, TREE_BYTES - forStrip)
  return (
    <Box flexDirection="column">
      <Box>
        <Button key="prev" label="Prev" hotkey="p" onPress={() => selection.set(Math.max(0, index - 1))} />
        <Button
          key="next"
          label="Next"
          hotkey="n"
          onPress={() => selection.set(Math.min(list.length - 1, index + 1))}
        />
        <Button key="open" label="Open" hotkey="o" onPress={() => openExternally(io, item.path)} />
        <Text dimColor>
          {' '}
          {index + 1}/{list.length} {item.label}
        </Text>
      </Box>
      {sent && 'source' in sent ? (
        <Image source={sent.source} columns={columns} rows={rows} alt={`[${item.label}]`} />
      ) : (
        <Text dimColor>
          [{item.label}] {sent?.problem.split('\n')[0]}
        </Text>
      )}
      {hasStrip
        ? await strip(io, { Box, Button, Image, Text }, list, index, props.bodyColumns, config, selection, forStrip)
        : null}
    </Box>
  )
}

async function strip(
  io: Io,
  { Box, Button, Image, Text }: PaneElements,
  list: GalleryItem[],
  index: number,
  room: number,
  config: Config,
  selection: Selection,
  budget: number,
) {
  const thumbs = list.map((item) => pane(item, config, THUMB))
  // The terminal keeps a card's left column for its focus bar.
  const widths = thumbs.map((thumb, i) => Math.max(thumb.columns, String(i + 1).length) + 1)
  const { start, end } = stripWindow(widths, index, room, 1)
  const sources = await sourcesOf(
    io,
    list.slice(start, end).map(({ path }, offset) => ({ path, columns: thumbs[start + offset]!.columns })),
    config.cellWidthPx,
    budget,
  )
  return (
    <Box marginTop={1} columnGap={1}>
      {list.slice(start, end).map((item, offset) => {
        const i = start + offset
        const sent = sources[offset]!
        return (
          <Button key={`thumb-${i}`} label={`${i + 1} ${item.label}`} plain onPress={() => selection.set(i)}>
            <Box flexDirection="column" height={THUMB.rows + 1} justifyContent="flex-end">
              {'source' in sent ? <Image source={sent.source} {...thumbs[i]!} alt={`[${i + 1}]`} /> : null}
              <Text bold={i === index} dimColor={i !== index}>
                {i + 1}
              </Text>
            </Box>
          </Button>
        )
      })}
    </Box>
  )
}
