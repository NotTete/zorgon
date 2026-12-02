# Mermaid isolation decision record

**Date:** 2026-12-02  
**Milestone:** M0 security spike  
**Status:** accepted

## Question

Can Mermaid render safely without exposing Tauri IPC or the main page's DOM to
untrusted diagram source?

## Spike

Rust registers a second custom protocol:

```rust
.register_uri_scheme_protocol("diagram", protocol::handle_diagram)
```

It serves the embedded `diagram.html` and its hashed assets from
`diagram://localhost/diagram.html` with `X-Content-Type-Options: nosniff`, no
store, and a strict CSP. The main page embeds:

```html
<iframe
  sandbox="allow-scripts allow-same-origin"
  src="diagram://localhost/diagram.html">
</iframe>
```

The harness:

1. deletes Tauri globals if any are present,
2. checks `window.parent.document` (records `parentAccessible`),
3. dynamically imports Mermaid,
4. receives `{ id, code, theme, width }` by `postMessage`,
5. renders with `securityLevel: "strict"`, text-only labels, and no click/call
   directives,
6. posts the SVG and its height back.

The parent sanitizes the SVG and replaces it with a scoped Base16 stylesheet.
The frame stays invisible and is reused for every diagram in the document.

## WebKitGTK finding

With `sandbox="allow-scripts"` alone (opaque origin):

- the iframe `load` event fired,
- the HTML was served by the protocol handler,
- **no JavaScript asset request was made**,
- the harness never posted ready,
- the frame timeout fired.

Adding `allow-same-origin` while keeping the frame on the separate
`diagram://localhost` origin made module scripts load, the CSP `'self'` source
match, and Mermaid render immediately. This is a WebKitGTK behavior: a
sandboxed opaque origin does not satisfy `script-src 'self'`, and module scripts
are treated as cross-origin.

This does **not** grant access to the main page: the app is served from
`tauri://localhost` (or the Vite origin in dev), while the frame is
`diagram://localhost`. The runtime probe reports:

```text
worker ready (ipc=false, parentAccessible=false)
```

No Tauri initialization script is injected into the frame (the probe found no
`__TAURI_INTERNALS__`), and the harness purges the known globals before
importing Mermaid anyway.

## Decision

Use the separate-origin iframe with `allow-scripts allow-same-origin` and no
same-origin fallback. This gives the practical isolation the plan requires —
no parent DOM access, no Tauri IPC, strict CSP — while working on WebKitGTK.
If the `diagram://` protocol is missing, Mermaid fails closed with an error and
the original fence is shown.

Do **not** change the iframe to load from the app origin, do not serve app pages
from `diagram://`, and do not remove the `parentAccessible` probe without
re-testing on the target WebKitGTK version.

## Checks performed

- Main page with Mermaid, math, Graphviz, images, alerts, and malicious fixture.
- `diagram://` handler logs asset requests and MIME types.
- Iframe reports `ipc=false` and `parentAccessible=false`.
- Mermaid rejects `click` and init directives and renders a normal flowchart.
- Returned SVG goes through DOMPurify; scripts, styles, foreignObject, links,
  and external references are removed.
- Generated Base16 stylesheet preserves readable labels and edges without
  accepting document CSS.

## Residual work

- Re-run the probe after WebKitGTK or Tauri upgrades.
- Consider a sidecar renderer if a future Mermaid version requires weaker CSP
  or a larger runtime.
- Fuzz Mermaid SVG output and Graphviz SVG sanitization in CI when available.
