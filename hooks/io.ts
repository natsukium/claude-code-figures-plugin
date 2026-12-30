import type { EngineInterface, SessionMessage } from 'claude-code'

export type RunResult = Awaited<ReturnType<EngineInterface['process']['run']>>

/**
 * Everything the plugin reaches outside itself. The engine refuses a module
 * that passes `$` across an import, so register.tsx builds this from `$` and
 * the rest of the plugin sees only it.
 */
export type Io = {
  run(argv: string[], init: { stdin: string; timeoutMs: number }): Promise<RunResult>
  exists(path: string): Promise<boolean>
  readText(path: string): Promise<string>
  /** The file's bytes, or its first `length`; rejects for more than 4 MiB. */
  readBase64(path: string, length?: number): Promise<string>
  /** Undefined for a missing file. */
  fileSize(path: string): Promise<number | undefined>
  write(path: string, text: string): Promise<void>
  tmpdir(): Promise<string | undefined>
  /** Whether Claude Code draws its own thumbnails of tool images in fullscreen. */
  hasBuiltinThumbnails(): Promise<boolean>
  /**
   * One cell's size in the display's pixels, where the terminal reports it.
   * A row that reads this while drawn is drawn again when the font changes, so
   * only one with a picture to place should.
   */
  cellPixels(): Promise<{ width: number; height: number } | undefined>
  /** Whether the terminal can open a picture by its path on this machine. */
  terminalReadsFiles(): Promise<boolean>
  /** The terminal's `fg;bg` colors, where it exports them. */
  colorfgbg(): Promise<string | undefined>
  /** Claude Code's own `theme` setting. */
  claudeTheme(): Promise<unknown>
  messages(): Promise<readonly SessionMessage[]>
  toast(text: string): unknown
  pluginRoot: string
  /** Aborts when the engine drops the dispatch this Io was made for; it rejects the dispatch's runs after. */
  signal: AbortSignal
}
