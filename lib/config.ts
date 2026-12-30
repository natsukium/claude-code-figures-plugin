export type Config = {
  /** `auto` follows Claude Code's theme; anything else is a fixed renderer theme. */
  theme: string
  background: string
  scale: number
  cellWidthPx: number
  cellAspect: number
  maxColumns: number
  maxRows: number
  toolImages: boolean
  toolImageMaxRows: number
  /** Renderer ids in preference order; see hooks/renderers/index.ts. */
  renderers: string[]
}

export function parseConfig(options: Record<string, unknown>): Config {
  return {
    theme: String(options.theme ?? 'auto'),
    background: String(options.background ?? 'transparent'),
    scale: Number(options.scale ?? 2),
    cellWidthPx: Number(options.cell_width_px ?? 8),
    cellAspect: Number(options.cell_aspect ?? 2.1),
    maxColumns: Number(options.max_columns ?? 120),
    maxRows: Number(options.max_rows ?? 30),
    toolImages: options.tool_images !== false,
    toolImageMaxRows: Number(options.tool_image_max_rows ?? 12),
    renderers: String(options.renderers ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter((id) => id !== ''),
  }
}

/**
 * The options with the cell's shape as the terminal reported it, where it did.
 * Its width is not taken: it counts the display's pixels, which on a
 * high-density display are smaller than the CSS pixels diagrams are laid out in.
 */
export const withCellPixels = (config: Config, cell: { width: number; height: number } | undefined): Config =>
  cell !== undefined && cell.width > 0 && cell.height > 0 ? { ...config, cellAspect: cell.height / cell.width } : config
