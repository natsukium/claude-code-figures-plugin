import type { Io } from '../io'
import { type Exec, MissingCommand, failure } from './exec'

export async function rasterizeSvg(
  exec: Exec,
  svg: string,
  path: string,
  zoom: number,
  sansSerif: string | undefined,
): Promise<{ error: string } | undefined> {
  const font = sansSerif ? ['--sans-serif-family', sansSerif] : []
  const png = await exec(['resvg', ...font, '--zoom', String(zoom), '-', path], svg)
  return png.exitCode === 0 ? undefined : failure('resvg', png)
}

// resvg resolves font names without fontconfig and maps sans-serif to a font
// literally named Arial, which most Linux systems lack; text in a family it
// cannot find is dropped. Without fc-match (macOS), Arial is there anyway.
export async function sansSerifFamily(exec: Exec): Promise<string | undefined> {
  try {
    const result = await exec(['fc-match', '-f', '%{family[0]}', 'sans-serif'])
    return result.exitCode === 0 ? result.stdout.trim() || undefined : undefined
  } catch (error) {
    if (!(error instanceof MissingCommand)) throw error
    return undefined
  }
}

const CONVERTERS = (from: string, to: string) => [
  ['magick', from, to],
  ['sips', '-s', 'format', 'png', from, '--out', to],
]

const RESIZERS = (from: string, to: string, width: number) => [
  ['magick', from, '-resize', `${width}x`, to],
  ['sips', '--resampleWidth', String(width), from, '--out', to],
]

/** A copy `width` pixels wide, made once. */
export async function shrinkPng(
  io: Io,
  exec: Exec,
  path: string,
  width: number,
): Promise<{ path: string } | { error: string }> {
  const small = `${path.replace(/\.png$/, '')}-w${width}.png`
  if (await io.exists(small)) return { path: small }
  const part = `${small}.${Math.random().toString(36).slice(2)}.png`
  for (const argv of RESIZERS(path, part, width)) {
    try {
      const resized = await exec(argv)
      if (resized.exitCode !== 0) return failure(argv[0]!, resized)
      const moved = await exec(['mv', part, small])
      return moved.exitCode === 0 ? { path: small } : failure('mv', moved)
    } catch (error) {
      if (!(error instanceof MissingCommand)) throw error
    }
  }
  return { error: 'too large to send to this terminal without magick or sips on PATH to shrink it' }
}

export async function convertToPng(exec: Exec, from: string, to: string): Promise<{ error: string } | undefined> {
  for (const argv of CONVERTERS(from, to)) {
    try {
      const result = await exec(argv)
      return result.exitCode === 0 ? undefined : failure(argv[0]!, result)
    } catch (error) {
      if (!(error instanceof MissingCommand)) throw error
    }
  }
  return { error: 'converting to PNG needs magick or sips on PATH' }
}
