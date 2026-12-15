import type { Io } from '../io'
import type { Exec } from './exec'

import { type Size, pngSize } from '../../lib/png'

export async function readPngSize(io: Io, path: string): Promise<Size> {
  return pngSize(await io.readBase64(path))
}

// A screenshot can be megabytes; reading only its header keeps that out of
// the hooks environment.
export async function readPngHeader(exec: Exec, path: string): Promise<Size> {
  const head = await exec(['sh', '-c', 'head -c 24 "$1" | base64', 'sh', path])
  return pngSize(head.stdout.replace(/\s/g, ''))
}
