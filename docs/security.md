# Security model

Zorgon is a read-only viewer for arbitrary, untrusted Markdown. The design
assumes the file, its images, its links, and its diagrams are hostile.

## Invariants

1. No document-provided JavaScript executes in the main viewer page.
2. Only bundled scripts and the Tauri IPC bridge run in the main page.
3. Document-provided HTML is escaped by default and sanitized when raw HTML
   is enabled; document CSS is stripped.
4. File access is limited to explicitly opened document directories plus
   configured `allowed_roots`.
5. Network access never happens just because a document is opened. Remote
   images are opt-in, one at a time, and HTTPS-only.
6. There is no broad `fs` plugin capability. File reads go through validated
   Rust commands and a scoped custom protocol.
7. Diagrams are bounded in count, source size, output size, and runtime.

## Main page

- `markdown-it` is configured with `html = false` by default, so every raw
  HTML tag in the document is escaped by the parser. With
  `security.allow_html = true`, the full rendered output is still passed
  through DOMPurify.
- DOMPurify removes `script`, `style`, `iframe`, `object`, `embed`, `form`,
  `base`, `meta`, `link`, `template`, and similar elements, plus event handlers,
  `srcdoc`, `srcset`, `ping`, and form attributes.
- A DOMPurify hook strips `style` attributes from everything except KaTeX
  output. KaTeX wrappers receive a random per-render marker that untrusted HTML
  cannot predict, so a document cannot opt into the style exception.
- Link `href`s are checked again in the DOM. `javascript:`, `data:`,
  `vbscript:`, `blob:`, and protocol-relative links are removed. Clicking a
  link always goes through the Rust `resolve_link`/`open_target` commands.
- The main CSP is:

  ```text
  default-src 'none';
  script-src 'self';
  style-src 'self' 'unsafe-inline';
  img-src 'self' zorgon: data: https:;
  font-src 'self' data:;
  connect-src 'self' ipc: http://ipc.localhost;
  frame-src 'self' diagram: http://diagram.localhost;
  object-src 'none';
  base-uri 'none';
  form-action 'none';
  media-src 'self' zorgon: https:
  ```

  Tauri may add hashes/nonces for its own initialization scripts; it does not
  disable CSP asset modification.

## Paths and the image protocol

`read_document` canonicalizes the user-selected file, enforces the document size
limit, and requires valid UTF-8. The directory of every opened document is added
to an in-memory root set.

Local images are rewritten to:

```text
zorgon://localhost/?p=<percent-encoded absolute path>
```

The protocol handler:

1. canonicalizes the path (resolving symlinks),
2. requires it to be under an open document directory or `allowed_roots`,
3. requires a regular file and a size below `max_image_bytes`,
4. infers the MIME type and requires `image/*`,
5. serves the bytes with `X-Content-Type-Options: nosniff` and `no-store`.

Relative links use the same root set in Rust. A link that escapes the roots is
rejected. Remote links are allowlisted to `http`, `https`, `mailto`, and `tel`;
local files and directories open through the system opener only after an
explicit click.

## Mermaid

Mermaid is the most complex renderer and therefore isolated:

- `diagram://` is a separate custom-protocol origin implemented in Rust. It
  serves only embedded diagram assets with strict MIME and path checks.
- The harness runs in an iframe with `sandbox="allow-scripts allow-same-origin"`.
  `allow-same-origin` is required for WebKitGTK to load module scripts and honor
  the frame CSP; because the frame is served from `diagram://localhost`, it
  remains a different origin from the app. Accessing `window.parent.document`
  is blocked (runtime probe reports `parentAccessible=false`). The frame is not
  loaded from the app origin and there is no same-origin fallback: if the
  protocol is unavailable, Mermaid fails closed.
- The harness checks for and removes `__TAURI_INTERNALS__`, `__TAURI__`,
  `__TAURI_INVOKE__`, and `ipc` before dynamically importing Mermaid. Tauri
  currently injects IPC into the main frame only; the probe reports `ipc=false`,
  and the purge is a second line of defense.
- Diagram CSP:

  ```text
  default-src 'none';
  script-src 'self' diagram: diagram://localhost;
  style-src 'self' 'unsafe-inline';
  img-src data:;
  font-src data:;
  connect-src 'none';
  object-src 'none';
  base-uri 'none';
  form-action 'none'
  ```

- Mermaid source is rejected if it is oversized, contains `%%{` init
  directives, `click` directives, or `call`/`callback` directives. Mermaid runs
  with `securityLevel: "strict"`, root `htmlLabels: false`, `maxTextSize`, and
  `maxEdges`.
- The returned SVG is sanitized with DOMPurify's SVG profile. Scripts, style
  elements, `foreignObject`, images, anchors, event handlers, external
  `href`/`xlink:href`, and external `url(...)` references are removed. Because
  Mermaid's own stylesheet is discarded, Zorgon injects a scoped stylesheet
  generated only from the trusted Base16 theme.

See [mermaid-isolation.md](mermaid-isolation.md) for the spike results and the
decision record.

## Graphviz

- Native `dot` is spawned directly (`Command::new("dot")`), with source on stdin
  and no shell.
- Source is limited by `max_diagram_bytes`; output is capped at 4 MiB; the child
  is killed after `diagram_timeout_ms`.
- `image`, `shapefile`, `href`, `URL`, and HTML-with-image constructs are
  rejected before `dot` runs, preventing accidental local file reads and
  external references.
- The SVG is sanitized in the frontend: scripts, styles, `foreignObject`,
  anchors, images, event handlers, external references, and non-fragment
  `href`s are removed. On failure or timeout, the original fence is shown.

## Limits

Defaults:

| Limit | Default |
| --- | --- |
| document size | 10 MiB |
| image size | 20 MiB |
| diagrams per document | 50 |
| diagram source | 100 KiB |
| Graphviz timeout | 5 s |
| Graphviz output | 4 MiB |
| KaTeX expansion | 1000 |
| KaTeX max size | 100 |

Diagrams render lazily with `IntersectionObserver` and are cached by source
hash and theme name. Remote images are not requested until the user clicks.

## Capabilities

`src-tauri/capabilities/default.json` grants only:

- core window actions (close, title, minimize/show/hide),
- the dialog `open` action,
- clipboard write.

The frontend does not use the `fs` plugin. The opener and clipboard plugins are
also callable from Rust with validation in `open_target` and the frontend's
copy paths.

## Test coverage

`tests/fixtures/security.md` exercises script tags, event handlers, dangerous
links, forms, iframes, Mermaid click directives, Graphviz image/HREF
attributes, CSS injection, remote trackers, and traversal paths.

Frontend tests cover sanitizer behavior, URL/image policy, KaTeX marker
preservation, diagram styling, search, and theme parsing. Rust tests cover
canonicalization, traversal, symlink escape, link resolution, scheme allowlists,
document limits, Graphviz color validation, unsafe Graphviz attributes, and
timeouts.

## Residual risks

- A 10 MiB Markdown document can still consume noticeable CPU while parsing;
  the limit is the primary bound in v1. A worker-based parser is future work.
- Remote images are fetched by WebKitGTK after an explicit click, so the local
  `max_image_bytes` protocol limit does not apply to them. HTTPS is required,
  referrers are suppressed, and the default policy is `ask`; a Rust-side proxy
  with byte limits is future work.
- Mermaid and DOMPurify are third-party parsers. They are sandboxed/sanitized,
  but a browser-engine or parser bug remains a residual risk. Keep WebKitGTK and
  dependencies updated.
- Wayland rendering requires `gsettings-desktop-schemas` so GTK can report a
  valid DPI; a missing schema is a packaging/rendering issue, not a security
  boundary. The Nix package and dev shell provide it. The X11 fallback is only
  for unrelated graphics-driver problems.
- The diagram-origin choice relies on the iframe origin remaining distinct from
  the app origin. Do not change the `diagram://` handler to serve app pages or
  add a same-origin fallback without re-running the isolation probe.
