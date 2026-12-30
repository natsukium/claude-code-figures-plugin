import type { ImageSource } from 'claude-code'

import type { Io } from '../io'
import { pngSize } from '../../lib/png'
import { shares } from '../../lib/shares'
import { execWith } from '../pipeline/exec'
import { shrinkPng } from '../pipeline/raster'

/** The engine's bound on the bytes of all Images in one tree. */
export const TREE_BYTES = 2 * 1024 * 1024

const PNG_HEADER_BYTES = 24
const SHRINK_ATTEMPTS = 4

export type Placed = { path: string; columns: number }
export type Sent = { source: ImageSource } | { problem: string }

/**
 * What to hand each Image: the file's path where the terminal opens it, which
 * keeps the bytes out of the hooks environment, and its bytes elsewhere. The
 * bytes of all of them stay within `budget`, by shrinking those over their share.
 */
export async function sourcesOf(
  io: Io,
  pictures: readonly Placed[],
  cellWidthPx: number,
  budget = TREE_BYTES,
): Promise<Sent[]> {
  if (pictures.length === 0) return []
  if (await io.terminalReadsFiles()) return pictures.map(({ path }) => ({ source: { file: path, format: 'png' } }))
  const sizes = await Promise.all(pictures.map(({ path }) => io.fileSize(path)))
  const allowed = shares(
    sizes.map((size) => size ?? 0),
    budget,
  )
  return Promise.all(
    pictures.map(async ({ path, columns }, i): Promise<Sent> => {
      const size = sizes[i]
      if (size === undefined) return { problem: 'its file is gone from the cache' }
      try {
        const fitting =
          size <= allowed[i]! ? { path } : await shrunk(io, path, size, allowed[i]!, columns * cellWidthPx)
        return 'problem' in fitting ? fitting : { source: { png: await io.readBase64(fitting.path) } }
      } catch (error) {
        // The engine has dropped this render, so its failure says nothing of the picture.
        if (io.signal.aborted) throw error
        return { problem: error instanceof Error ? error.message : String(error) }
      }
    }),
  )
}

// Starts at twice the width drawn, which stays sharp on a high-density display.
// A PNG's size goes roughly with its area, so each miss gives the next width.
async function shrunk(
  io: Io,
  path: string,
  size: number,
  allowed: number,
  drawnPx: number,
): Promise<{ path: string } | { problem: string }> {
  const exec = execWith(io)
  const { width: fullWidth } = pngSize(await io.readBase64(path, PNG_HEADER_BYTES))
  const next = (width: number, bytes: number) => Math.floor(width * Math.sqrt(allowed / bytes) * 0.9)
  let width = Math.round(drawnPx * 2)
  if (width >= fullWidth) width = next(fullWidth, size)
  for (let attempt = 0; attempt < SHRINK_ATTEMPTS && width > 0; attempt++) {
    const copy = await shrinkPng(io, exec, path, width)
    if ('error' in copy) return { problem: copy.error }
    const bytes = (await io.fileSize(copy.path)) ?? Infinity
    if (bytes <= allowed) return copy
    width = next(width, bytes)
  }
  return { problem: 'too large to send to this terminal' }
}
