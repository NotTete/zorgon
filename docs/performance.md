# Performance notes

Zorgon is a reading app, so the useful metric is not raw throughput but **time
until the user can read or move through a document**. The work here targets
three paths: startup, scrolling, and switching back to a page that was already
open.

## What changed

- **Lazy-loaded heavy, optional features.** KaTeX, highlight.js, DOMPurify,
  js-yaml, and the diagram renderer are now separate chunks. A document that
  does not contain math, code fences, raw HTML, YAML frontmatter, or diagrams
  never downloads or parses them.
- **Code highlighting runs after the first paint.** Fenced code is rendered as
  escaped text immediately, then highlighted in small idle-time slices. Copy
  buttons and search still work against the plain code in the meantime.
- **TOC work is deferred.** Headings are collected immediately, and the list of
  TOC `<li>` nodes is built only when the panel is opened. Heading layout is
  measured lazily after paint instead of during the document swap.
- **Page and DOM LRU caches.** Documents, rendered HTML, and detached DOM trees
  are cached in byte-budgeted LRU caches (24 pages / 48 MiB documents / 32 MiB
  HTML / 48 MiB DOM by default). Opening a recently visited page moves its
  existing DOM nodes back into `#content` instead of re-reading and re-parsing
  the file. A cheap metadata check replaces the background full-file read; the
  content is only re-read when the file actually changed. History keeps 32 MiB
  of document references; older entries fall back to the page cache or disk.
- **Speculative open.** Hovering a local link, or highlighting a file
  suggestion in `:open`, peeks at the target document. After a short idle
  period Zorgon also pre-renders the HTML and a detached DOM tree. The file's
  directory is not granted access until the user actually opens it.
- **Cheap keyboard scrolling.** The computed line height is cached and
  invalidated on zoom/resize instead of forcing a style recalculation for every
  `j`/`k`.
- **Heavy block containment.** Off-screen `pre` and `table` blocks use
  `content-visibility: auto`; text blocks stay fully laid out so TOC offsets,
  heading navigation, live-reload anchoring, and search scrolling stay exact.
- **Mermaid sizing.** The SVG sanitizer removes Mermaid's inline `max-width`
  style, so the intrinsic `viewBox` width/height is restored. Without it, a
  tall diagram scales to the full column width and its text becomes enormous.
- **Critical background CSS.** `src/styles/critical.css` paints the theme
  background before the app CSS arrives, avoiding a white flash. It is an
  external stylesheet, not an inline `<style>`.

## Measurements

Environment: Node 24.22, headless Chromium 158, production `vite build`, local
HTTP server. Documents were synthetic Markdown with sections, links, code
blocks, and tables: 2.4 KiB, 208 KiB, and 1.06 MiB. The numbers below are a
representative run on one machine, not a universal benchmark.

| Metric | Before | After |
| --- | ---: | ---: |
| Main JS chunk | 476 kB (171 kB gzip) | 262 kB (100 kB gzip) |
| KaTeX loaded at startup | Yes (261 kB) | No, only for math documents |
| Startup paint, 2.4 KiB | 76 ms | 56 ms |
| Startup paint, 208 KiB | 159 ms | 105-115 ms |
| Startup paint, 1.06 MiB | 367 ms | 270-310 ms |
| Page swap paint, 208 KiB | 79-93 ms | 31-44 ms |
| Page swap paint, 1.06 MiB | 288-327 ms | 152-183 ms |
| `:open` a prefetched 200 KiB page | 22 ms sync / 49 ms paint | 6-11 ms sync / 31-37 ms paint |
| 60 `j` key presses, average | 0.31 ms | 0.22 ms |

The page-swap numbers include the browser's layout and paint after new nodes
are inserted. Revisiting a page that was opened during the same session is
usually the low end of the ranges; opening a new page from disk is the high
end.

### History back/forward (`Ctrl+J` / `Ctrl+K`)

Rapid history presses are coalesced into one render on the next animation
frame, so intermediate pages in a burst are skipped instead of each triggering
a synchronous render. In a 60-press alternating test on a 186 KiB document:

- key handler: ~0.1 ms average
- frame median: 16.8 ms (60 fps)
- frame p95: ~41 ms
- frames over 50 ms: 0

For a 1.06 MiB document the key handler is still ~0.1 ms, but each displayed
page still costs roughly 150-200 ms of browser layout/paint. The cache removes
the Markdown parse, not the layout. Keeping 1 MiB documents at 60 fps during
rapid history switching would need block virtualization (or applying
`content-visibility` to every top-level block, which currently makes TOC and
scroll offsets less exact).

## Verification

```bash
npm test
nix develop --command cargo test --manifest-path src-tauri/Cargo.toml
```

The frontend suite includes LRU eviction tests. The Rust suite covers document
limits, path resolution, symlink/traversal rejection, Graphviz limits, and
command history.

## CSP note

Do not add inline `<style>` blocks to `index.html`. Tauri injects a style nonce
for them, and a nonce makes the CSP ignore `'unsafe-inline'`. That blocks the
inline `style` attributes KaTeX needs for superscript/fraction positioning and
the `<style>` element Mermaid needs for its diagram colors. With those styles
blocked, math renders misaligned and dark-theme Mermaid diagrams become black.

Keep critical CSS in an external stylesheet (`src/styles/critical.css`).
`tests/csp.test.ts` guards against reintroducing an inline style block. The
Mermaid sanitizer also restores the intrinsic `viewBox` size as `width`/`height`
attributes so tall diagrams keep their intended size.
