import type { Elements } from 'claude-code'

import type { Config } from '../../lib/config'
import { type Fit, LEGIBLE_SCALE, type Size, type Viewport } from '../../lib/layout'
import type { Io } from '../io'
import type { Outcome } from '../pipeline/index'
import { sourcesOf } from './sources'

export type TerminalElements = Pick<Elements['terminal'], 'Box' | 'Image' | 'Text'>

export type Placement = {
  config: Config
  fit(natural: Size, viewport: Viewport): Fit
  /** Shown under a picture drawn below LEGIBLE_SCALE. */
  enlarge: string
}

export const INDENT = 2

export async function pictures(
  io: Io,
  { Box, Image, Text }: TerminalElements,
  outcomes: Outcome[],
  { config, ...placement }: Placement,
  viewport: Viewport,
  labels: string | readonly string[],
) {
  const room = { columns: viewport.columns - INDENT, rows: viewport.rows }
  const drawn = outcomes.flatMap((outcome) =>
    'path' in outcome ? [{ outcome, fit: placement.fit(outcome, room) }] : [],
  )
  const sources = await sourcesOf(
    io,
    drawn.map(({ outcome, fit }) => ({ path: outcome.path, columns: fit.columns })),
    config.cellWidthPx,
  )
  return outcomes.map((outcome, i) => {
    const label = typeof labels === 'string' ? labels : (labels[i] ?? 'image')
    if ('skipped' in outcome) return null
    if ('error' in outcome) {
      return (
        <Box key={`${label}-${i}`} marginLeft={INDENT}>
          <Text color="error">
            {label}: {outcome.error.split('\n')[0]}
          </Text>
        </Box>
      )
    }
    const at = drawn.findIndex((d) => d.outcome === outcome)
    const { columns, rows, scale } = drawn[at]!.fit
    const sent = sources[at]!
    if ('problem' in sent) {
      return (
        <Box key={`${label}-${i}`} marginLeft={INDENT}>
          <Text dimColor>
            [{label} {i + 1}] {sent.problem.split('\n')[0]} · {placement.enlarge}
          </Text>
        </Box>
      )
    }
    return (
      <Box key={`${label}-${i}`} marginLeft={INDENT} marginTop={1} flexDirection="column">
        <Image source={sent.source} columns={columns} rows={rows} alt={`[${label} ${i + 1}]`} />
        {scale < LEGIBLE_SCALE ? (
          <Text dimColor>
            shown at {Math.round(scale * 100)}% · {placement.enlarge}
          </Text>
        ) : null}
      </Box>
    )
  })
}

export type RowViewport = Viewport & { isFullscreen: boolean }

export const viewportOf = (e: {
  viewport?: { columns: number; rows: number; isFullscreen?: boolean }
}): RowViewport => ({
  columns: e.viewport?.columns ?? 80,
  rows: e.viewport?.rows ?? 40,
  isFullscreen: e.viewport?.isFullscreen === true,
})
