# figures

A Claude Code mod that draws diagrams, LaTeX math, and images from tool results as pictures in the
terminal transcript, using the kitty graphics protocol.

![A reply with a mermaid flowchart and a LaTeX formula, each drawn as a picture under its source](docs/demo.png)

## Quick start

You need Claude Code 2.1.345 or later with mods (function-hook plugins) enabled, running in kitty
0.28 or later, Ghostty, or iTerm2 3.5 or later (in fullscreen mode). Another terminal that supports the
kitty graphics protocol, or tmux, needs a little setup; see [Terminal support](#terminal-support).

```sh
claude plugin marketplace add natsukium/claude-code-figures-plugin
claude plugin install figures@figures
```

Then put [`resvg`](https://github.com/linebender/resvg) on `PATH` (`brew install resvg`,
`cargo install resvg`, or your distribution's package). With resvg alone, mermaid diagrams, SVG,
and math are drawn, sharp on a high-density display. Optionally, add:

- [`mmdr`](https://github.com/1jehuang/mermaid-rs-renderer) (`cargo install mermaid-rs-renderer`),
  which draws mermaid in milliseconds and is tried before the bundled renderer.
- Graphviz's `dot` and [`d2`](https://d2lang.com), to draw those languages.

See [Renderers](#renderers) for the details.

## What it draws

- **Diagrams.** A code block tagged `mermaid`, `dot` (or `graphviz`), `d2`, or `svg` in Claude's
  reply is drawn under the reply. The code stays visible above the picture.
- **Math.** Display math, written as `$$ … $$`, `\[ … \]`, or a `math`, `latex`, or `tex` code
  block, is typeset with [MathJax](https://www.mathjax.org). Inline `$…$` stays text, since a
  picture cannot sit inside a line of text. A `latex` block holding a whole document
  (`\documentclass`) stays code.
- **Images from tools.** When `Read` opens a PNG, JPEG, GIF, WebP, or SVG file, or an MCP tool
  returns a screenshot, the image is drawn under the tool's row, where Claude Code otherwise shows
  only its size. An image in one of those formats that Claude sends to another device with
  `SendUserFile` is drawn under its attachment line, so it is on screen when you come back to the
  terminal.

![Read on a chart PNG, drawn as a thumbnail under the collapsed tool row, with Claude's answer below it](docs/tool-image.png)

In fullscreen mode, Claude Code 2.1.346 and later may draw its own thumbnail of a PNG, JPEG, GIF, or
WebP image in a tool's result. The plugin then leaves that image to Claude Code, and still draws
SVGs and files sent with `SendUserFile`, and lists every picture in
[`/figures`](#small-pictures-and-the-figures-pane). In iTerm2 this takes iTerm2 3.7.9 and Claude
Code 2.1.354, outside tmux. To have the plugin draw them all, start Claude Code with
`CLAUDE_CODE_IMAGE_THUMBNAILS=0`.

Images in a collapsed group of tool calls are drawn as thumbnails. Pressing ctrl+o expands the
group and draws them at the size a diagram gets.

The plugin also ships a `diagrams` skill, which tells Claude which languages are drawn and how to
write them so they render.

## Small pictures and the `/figures` pane

A diagram, formula, or expanded tool image is fitted inside `max_columns` and `max_rows`. If that
would shrink it below 60% of its natural size, it may grow to the terminal's height, less a few rows
for the prompt. If it is still below 60%, usually because it is very wide, a note under it gives the
size it is shown at, such as `shown at 43% · /figures to enlarge, o there to open`. Thumbnails in a
collapsed tool group stay within `tool_image_max_rows` and say `ctrl+o or /figures to enlarge`.

`/figures` opens a pane with every picture of the session. It starts on the newest picture drawn
below 60%, or on the newest picture if none was shrunk that far. In fullscreen mode the pane fills
the window, and if you select part of a diagram's source or a tool row with the mouse before running
`/figures`, it starts on that picture instead.

| Key or action               | Effect                                             |
| --------------------------- | -------------------------------------------------- |
| `p`, `n`                    | Previous or next picture                           |
| Click a numbered thumbnail  | Jump to that picture                               |
| `o`                         | Open the picture with `open` (macOS) or `xdg-open` |
| Escape, or your next prompt | Close the pane                                     |

When the session is resumed or forked, `/figures` opens on the picture the pane was left on.

![The /figures pane filling the window, showing the chart at full width with numbered thumbnails of the session's pictures below it](docs/figures-pane.png)

## Renderers

Each kind of picture needs programs on `PATH`:

| Picture                    | Needs                                                                                                                                                                        |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mermaid`                  | One of [`mmdr`](https://github.com/1jehuang/mermaid-rs-renderer), [`mmdc`](https://github.com/mermaid-js/mermaid-cli), or `resvg` (for the bundled [pele](https://pele.run)) |
| `dot`, `graphviz`          | [Graphviz](https://graphviz.org)'s `dot`, and `resvg`                                                                                                                        |
| `d2`                       | [`d2`](https://d2lang.com), and `resvg`                                                                                                                                      |
| `svg`, math                | `resvg`                                                                                                                                                                      |
| Tool images other than PNG | `magick` ([ImageMagick](https://imagemagick.org)) or `sips` (built into macOS)                                                                                               |

- Mermaid is tried with mmdr first, since it renders in milliseconds where mmdc starts a headless
  browser. If mmdr fails on a block and mmdc is installed, mmdc draws it with mermaid.js
  itself. The bundled pele comes last and needs only resvg; set `renderers` to `pele` to prefer it.
- Without resvg, mmdr writes its PNG at 1x, which looks soft on a high-density display. With
  resvg, the diagram is rendered to SVG and rasterized at the `scale` option.
- MathJax 4 and every glyph range of its New Computer Modern font are bundled and run inside
  Claude Code, so math needs no Node.js.
- If none of a block's renderers is installed, the block stays code and no error is shown, since
  it still reads as text. An error is shown only when an installed renderer fails.

## Terminal support

Claude Code draws a mod's pictures in kitty 0.28.0 or later, in Ghostty, and, in fullscreen mode, in
iTerm2 3.5 or later. It tells them by their XTVERSION reply, so setting `TERM` or `TERM_PROGRAM` has
no effect. In any other terminal, pictures are replaced by their `alt` text, such as
`[mermaid diagram 1]`.

To use the plugin in another terminal that supports the kitty graphics protocol, set the override
Claude Code reads:

```sh
CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1 claude
```

Inside tmux 3.3 or later, running in one of the terminals above, pictures need these options:

```sh
tmux set -g allow-passthrough on
tmux set -g focus-events on
```

Then detach from tmux, attach again, and restart Claude Code, as also after attaching from another
terminal. Pictures are not drawn in a tmux popup, nor in iTerm2's `tmux -CC` mode.

Inside tmux, in iTerm2, and over SSH, the terminal cannot open the picture's file, so the plugin
sends its contents instead. Claude Code takes at most 2 MiB of them for one reply, tool row, or pane,
so pictures over that are first shrunk with `magick` or `sips`. Without either, a line in the
picture's place says it is too large.

To see what Claude Code decided, start it with `--debug` and look for the `Terminal capabilities:`
line in the debug log.

## Options

Set these with `/config` or `claude plugin configure figures`.

| Option                | Default       | Meaning                                                                                                                                                                                                    |
| --------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `theme`               | `auto`        | `auto` follows Claude Code's theme; or one of `dark`, `default`, `forest`, `neutral`, `modern` (mmdr only; mmdc draws `modern` as `default`). pele and math use light ink on `dark` and dark ink otherwise |
| `background`          | `transparent` | Diagram background; `transparent` lets the terminal's background show through                                                                                                                              |
| `scale`               | `2`           | Pixel density of the picture, 1 to 4; above 1 needs resvg                                                                                                                                                  |
| `renderers`           | (empty)       | Renderer ids in preference order, comma-separated; see below                                                                                                                                               |
| `tool_images`         | `true`        | Draw images found in tool results                                                                                                                                                                          |
| `max_columns`         | `120`         | Widest a picture may be, in cells; it is also kept inside the terminal                                                                                                                                     |
| `max_rows`            | `30`          | Tallest a picture may be, in cells, before it is grown for legibility                                                                                                                                      |
| `tool_image_max_rows` | `12`          | Tallest a tool-result thumbnail may be, in cells                                                                                                                                                           |
| `cell_width_px`       | `8`           | Assumed width of one terminal cell, in the pixels a diagram is laid out in                                                                                                                                 |
| `cell_aspect`         | `2.1`         | Height-to-width ratio of one terminal cell, where the terminal does not report it                                                                                                                          |

`renderers` chooses and orders the programs that draw each language. The ids are `mmdr`, `mmdc`,
and `pele` (mermaid), `dot`, `d2`, `svg`, and `mathjax`. If the list names any renderer of a
language, that language uses only the named ones, in the listed order; other languages keep their
defaults. So `mmdc` draws mermaid with mmdc alone, and `mmdc,mmdr` tries mmdc before mmdr. An id
that names no renderer is reported when a session starts.

## Limitations

- Where the terminal does not report its cell size, as in tmux, a picture's shape in cells is
  estimated from `cell_aspect`. Adjust it if pictures have blank margins or look stretched there. The
  scale a picture is drawn at always follows `cell_width_px`, since the size a terminal reports is in
  the display's own pixels, which are smaller than a diagram's on a high-density display.
- Mods cannot read the terminal's background color, so `theme=auto` follows Claude Code's own
  theme (`/config`): its `light` variants get light pictures, and the others dark ones. When
  Claude Code's theme is itself `auto`, its resolved value is not exposed; the plugin then reads
  `COLORFGBG` if the terminal sets it, and draws dark pictures otherwise.
- mmdr parses Mermaid on its own and does not match mermaid.js in every case. For example, a
  chained edge with labels (`A --> B -->|ok| C`) is misparsed; write one edge per line. Such a
  block renders without an error, so it is not handed to mmdc; set `renderers` to `mmdc` to avoid
  mmdr.
- pele also parses Mermaid on its own, and lays text out by Arial's widths. resvg draws it in the
  system's sans-serif font, so with a wider one, such as DejaVu Sans, labels fill their boxes
  tightly.
- pele masks lines behind edge labels with the background color. With `background` left
  `transparent`, it assumes `#1e1e1e` on `dark` and `#ffffff` otherwise, so on a terminal of
  another color those masks show as boxes; set `background` to the terminal's color to hide them.
- Text in a script the math font lacks, such as `\text{日本語}`, is drawn by resvg with a system
  font.
- Claude Code does not tell a mod whether it draws its own thumbnails, so the plugin works it out from
  the version and the environment. It cannot tell the first session after an install or upgrade, or a
  Claude apps gateway session, where Claude Code may draw none and the image is then missing. If an
  image in a tool's result is missing or drawn twice in fullscreen mode, set
  `CLAUDE_CODE_IMAGE_THUMBNAILS` to `0` or `1`, which both follow.
- An SVG that `Read` returned only part of is not drawn. An image sent with `SendUserFile` is read
  from disk when its row is first drawn, so overwriting the file later does not change the picture.
- Outside fullscreen mode the `/figures` pane shares the screen with the prompt, so in a short
  terminal it has only a few rows; `o` opens the picture at full size outside the terminal.

<details>
<summary>Cache</summary>

Each rendered PNG is cached under `$TMPDIR/claude-figures/`, named by a hash of the source and the
theme, so a resumed session draws its pictures again without rendering them. Files older than seven
days are removed when a session starts.

</details>

## Development

`tsconfig.json` extends the engine's typings in `.claude-plugin/types/`, which Vite and Vitest read
as well as tsc. Claude Code writes them only when it loads the plugin from this folder, and no
command writes them alone, so `pnpm types` starts `claude -p --plugin-dir .` with a dummy API key
and ignores the failed request once the typings exist. `build`, `test`, and `typecheck` run it
first. Claude Code is a dev dependency, so the scripts and `pnpm exec claude` use the version
pinned in `pnpm-lock.yaml`, whatever `claude` is on `PATH`.

```sh
pnpm install
pnpm build              # regenerate hooks/vendor/
pnpm test               # unit tests (Vitest, spec/*.spec.ts)
pnpm mutate             # mutation testing of those unit tests (Stryker)
pnpm typecheck
pnpm exec claude plugin validate .
pnpm exec claude plugin test .    # hooks through the engine (tests/engine/*.test.ts)
```

Claude Code loads `hooks/` as TypeScript source, so only third-party code is built. `pnpm build`
bundles MathJax, `@noble/hashes` and pele with Vite into `hooks/vendor/`, which is committed so
the repository stays installable as is. A hooks module imports no file over 1 MiB and cannot
import modules at run time, so the build splits the bundle into chunks and writes each of the
font's glyph ranges as JSON, which the plugin reads the first time a formula uses it.

The engine refuses a module that passes `$` across an import, so `hooks/register.tsx` wraps what
the plugin needs from `$` in an `Io` object (`hooks/io.ts`), and every other module takes that.
Modules that need neither, such as finding figures in a reply or a tool result, reading and
rewriting SVG, laying out pictures and reading the options, live in `lib/`. The Vitest specs test
them directly. The engine tests check that `hooks/` wires them to what Claude Code draws.

## License

Apache-2.0. `hooks/vendor/` is built from [MathJax](https://github.com/mathjax/MathJax-src) and its
[New Computer Modern font](https://github.com/mathjax/MathJax-fonts), both Apache-2.0, and from
[`@noble/hashes`](https://github.com/paulmillr/noble-hashes) and
[pele](https://github.com/obsidianmd/pele), both MIT.
