![Zorgon logo](packaging/zorgon.svg)

# Zorgon

A fast, minimal, read-only Markdown viewer for Linux, in the spirit of
Zathura. It uses Tauri v2 and the system WebKitGTK — no Electron, no Node.js at
runtime, no editing.

```
zorgon README.md
zorgon --watch notes.md
zorgon --theme base16-gruvbox-dark-hard README.md
zorgon - < notes.md
```

## Features

- GitHub-flavored Markdown: tables, task lists, strikethrough, autolinks,
  footnotes, emoji, heading anchors, definition lists.
- GitHub alerts (`[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`,
  `[!CAUTION]`) and YAML frontmatter (hidden, table, or code).
- KaTeX inline and block math.
- Mermaid diagrams in a sandboxed, separate-origin iframe.
- Graphviz diagrams through the native `dot` binary.
- Syntax highlighting with highlight.js.
- Base16 color schemes, built-in and user-provided YAML.
- Keyboard-first navigation, search, table of contents, command bar, history,
  zoom, lightbox, and live reload.
- Live reload keeps the visible content anchored when edits happen elsewhere,
  and follows changes that are on screen.
- One document per window; multiple windows; single-instance forwarding.
- Files, stdin, and a path-validated `zorgon://` image protocol.

## Build and run

With Nix (recommended):

```bash
nix build .#zorgon
nix run .#zorgon -- README.md
```

### NixOS module

The flake exports `nixosModules.default`, which installs a wrapped Zorgon with
declarative defaults:

```nix
{
  inputs.zorgon.url = "github:NotTete/zorgon";

  imports = [ inputs.zorgon.nixosModules.default ];

  programs.zorgon = {
    enable = true;
    theme = "rose-pine"; # or a built-in base16-* name
    themes.rose-pine = {
      variant = "dark";
      base00 = "#191724";
      # ... base01 through base0F
    };
    fontFamily = "Inter";
    fontSize = 16.0;
    monoFont = "JetBrainsMono Nerd Font";
    monoSize = 14.0;
    zoom = 1.0;
    settings.ui.line_height = 1.6; # any other config.toml key
  };
}
```

A theme can also be a path to an existing YAML file instead of an attrset.

The generated configuration is a fallback: an explicit `--config PATH` or an
existing `$XDG_CONFIG_HOME/zorgon/config.toml` takes precedence. Flake consumers
that do not use NixOS can call:

```nix
inputs.zorgon.lib.mkZorgon pkgs {
  settings = { ... };
  themes = { ... };
}
```

Development:

```bash
nix develop
npm install
npm run build
npm run tauri dev
```

`npm run tauri dev` builds the frontend once before starting Vite so the
`diagram://` protocol always has `dist/diagram.html` to serve.

### Wayland / DPI note

WebKitGTK derives its page zoom from the GTK font DPI. If the desktop interface
GSettings schema is missing, GTK reports `DPI=-1`, WebKitGTK computes a negative
page zoom, and the page collapses to a one-character-wide column
(`devicePixelRatio < 0`, negative `innerWidth`). This is a packaging problem,
not a Markdown or layout problem.

The Nix package and the `nix develop` shell both put
`gsettings-desktop-schemas` on `XDG_DATA_DIRS`, so Zorgon works under Wayland
out of the box, including NVIDIA + Hyprland. Manual builds must do the same.
If you see the collapsed layout, install `gsettings-desktop-schemas` (or add its
`share/gsettings-schemas/*` directory to `XDG_DATA_DIRS`) and restart. Zorgon
shows a banner explaining this when it detects an invalid DPI.

X11 remains a fallback for graphics-driver issues unrelated to the schema:

```bash
GDK_BACKEND=x11 zorgon README.md
```

## CLI

```text
zorgon [FILE] [OPTIONS]

  FILE                 Markdown file, or "-" for stdin
  --watch              enable automatic reload (default for local files)
  --no-watch           disable automatic reload
  --theme NAME         Base16 theme name
  --safe               disable raw HTML and remote images
  --no-mermaid         render Mermaid fences as code
  --no-graphviz        render Graphviz fences as code
  --no-math            do not render math
  --new-window         accepted for compatibility; new files open a new window
  --config PATH        TOML configuration file
```

## Keys

| Key | Action |
| --- | --- |
| `j` / `k`, `↓` / `↑` | scroll line |
| `Ctrl+d` / `Ctrl+u` | half page |
| `Ctrl+f` / `Ctrl+b`, `PageDown` / `PageUp`, `Space` | page |
| `gg` / `G` | top / bottom |
| `H` / `M` / `L` | top / middle / bottom |
| `{` / `}` | previous / next heading |
| `/` | search |
| `n` / `N` | next / previous match |
| `*` | search the current selection |
| `Tab` | table of contents |
| `:` | command bar |
| `r` | reload |
| `q` | quit |
| `+` / `-` / `0` | zoom in / out / reset |
| `Ctrl+j` / `Ctrl+k`, `Ctrl+o` / `Ctrl+i`, `Alt+←` / `Alt+→` | history back / forward (files and sections) |
| `gx` | open the link under the mouse |
| `yy` | copy selection, hovered link, or nearest code block |
| `?` | help |
| `Esc` | close overlay / clear search |

Counts work like Vim: `5j`, `3G` (third heading, or 30% down if there are fewer
headings). `Shift+click` on a relative Markdown link opens it in a new window.
History back/forward revisits both opened files and section jumps, like a
browser. Mouse side buttons also move back and forward. `Tab` opens or closes
the table of contents. With it open, `j`/`k` or `↑`/`↓` select a heading and
`Enter` jumps to it and closes the panel. In the search bar,
`Tab`/`Shift+Tab` cycle matches without moving focus. In the command bar,
`↑`/`↓` recall history matching the current prefix, `Tab`/`Shift+Tab` cycle
suggestions, and `Enter` confirms before running. Command history is shared by
all Zorgon instances.

Search and the command bar are the only text-input states. Bindings can be
overridden in the `[keys]` section of the config. Values are arrays of key
names, for example:

```toml
[keys]
scroll_down = ["j", "<Down>"]
scroll_up = ["k", "<Up>"]
quit = ["q", "Ctrl+q"]
```

## Commands

```text
:open [path]        open a file (dialog without a path)
:reload             re-read the file
:zoom 125           set zoom percentage
:search text        search
:toc                toggle the table of contents
:theme NAME         switch Base16 theme
:set key=value      change a setting at runtime
:help               show keys
:version            show version
:quit               close this window
```

The command bar fuzzy-finds at most three suggestions. `Tab`/`Shift+Tab` cycle
them, and `Enter` accepts the highlighted suggestion. Press `Enter` again to
run the command. `↑`/`↓` recall previous commands. `:open ` (or `Tab` from
`:open`) lists recent files first, then files near the current document.

Runtime settings: `font_size`, `mono_size`, `line_height`, `max_width`,
`font_family`, `mono_font`, `zoom`, `statusline`, `remote_images`,
`allow_html`, `math`, `mermaid`, `graphviz`, `frontmatter`, `watch`, `theme`.

## Configuration

Default path:

```text
$XDG_CONFIG_HOME/zorgon/config.toml
```

(usually `~/.config/zorgon/config.toml`; `--config PATH` overrides it.)

```toml
[ui]
theme = "auto"                 # auto | base16-* | user theme file stem
font_family = "Inter"
font_size = 16
line_height = 1.6
max_width = 900
mono_font = "JetBrainsMono Nerd Font"
mono_size = 14
zoom = 1.0
statusline = true
watch = true
single_instance_reuse = false  # true: open new files in the first window

[security]
allow_html = false             # opt-in DOMPurify-filtered raw HTML
remote_images = "ask"          # ask | allow | block
max_document_bytes = 10485760
max_image_bytes = 20971520
max_diagrams = 50
max_diagram_bytes = 102400
diagram_timeout_ms = 5000
allowed_roots = []             # extra directories local links/images may use

[markdown]
math = true
mermaid = true
graphviz = true
frontmatter = "hide"           # hide | table | code

[keys]
# scroll_down = ["j", "<Down>"]
# quit = ["q"]
```

### Themes

Standard Base16 YAML schemes work as-is. Drop them in:

```text
$XDG_CONFIG_HOME/zorgon/themes/*.yaml
```

The theme name is the file stem. Built-in schemes:

- `base16-default-dark`
- `base16-default-light`
- `base16-gruvbox-dark-hard`
- `base16-solarized-dark`
- `base16-nord`
- `base16-catppuccin-mocha`

`theme = "auto"` follows the system light/dark preference. A custom CSS file is
not supported in v1; Base16 is the only theme surface.

## Security model

Every document is treated as hostile.

- Raw HTML is disabled by default; document tags are escaped by the Markdown
  parser. When enabled, the rendered output is filtered through DOMPurify;
  document CSS and event handlers are removed, and only safe inline
  formatting/`details`/`summary`/`kbd` markup survives. KaTeX output keeps its
  own layout styles via a per-render random marker.
- Document JavaScript never runs in the main page. Links are intercepted and
  resolved through Rust; `javascript:`, `data:`, `vbscript:`, and unknown
  schemes are blocked.
- Local images use `zorgon://` and are canonicalized, checked against the open
  document directories and `allowed_roots`, size-limited, and served with an
  image MIME type. Path traversal and symlink escapes fail.
- Remote images default to `ask`; HTTP images are always blocked. Clicking
  "Load remote image" is the only network action for an image.
- Mermaid runs in a sandboxed iframe served from the separate `diagram://`
  origin, with no Tauri IPC and a strict CSP. The harness removes Tauri globals
  before importing Mermaid, Mermaid runs with `securityLevel: "strict"` and
  text-only labels, and directives such as `click`, `call`, and `%%{init}%%`
  are rejected. Returned SVG is sanitized and re-themed with generated CSS.
- Graphviz uses native `dot` without a shell, with input/output/timeout limits,
  blocked `image`/`shapefile`/`href`/`URL` attributes, and SVG sanitization.
- Tauri capabilities are limited to the window, dialog, and clipboard actions
  the viewer needs. There is no broad filesystem plugin scope.

See [docs/security.md](docs/security.md) and
[docs/mermaid-isolation.md](docs/mermaid-isolation.md) for details.

## Tests

```bash
npm test                 # renderer, sanitizer, URL policy, search, themes
cargo test --manifest-path src-tauri/Cargo.toml
nix build .#zorgon       # release build + Rust unit tests
```

Fixtures under `tests/fixtures/` include a full renderer sample, a malicious
document, and diagrams. The Rust tests cover path traversal, symlink escapes,
scheme allowlists, document limits, and Graphviz limits.

## Project layout

```text
src/                    frontend (TypeScript, Vite)
  renderer/             markdown, math, sanitizer, diagrams, enhancement
  ui/                   search, TOC, statusline, keymap, lightbox
  diagram/              sandboxed Mermaid harness
src-tauri/              Rust backend, Tauri config, capabilities
packaging/              desktop entry and icon
tests/                  frontend tests and fixtures
docs/                   security and isolation notes
flake.nix               dev shell and package
```

## License

MIT. See [LICENSE](LICENSE).
