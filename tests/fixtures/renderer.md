---
title: Zorgon renderer fixture
author: test
tags:
  - markdown
  - security
---

# Zorgon renderer fixture

A paragraph with **bold**, *italic*, ~~strikethrough~~, `inline code`, an
[external link](https://example.com), a [relative link](security.md), and an
auto-link <https://nixos.org>.

## GFM features

| Feature | Status |
| --- | :---: |
| Tables | yes |
| Task lists | yes |
| Footnotes | yes |

- [x] task done
- [ ] task pending

A footnote reference[^note] and an emoji :rocket:.

[^note]: Footnotes should render at the bottom.

> [!NOTE]
> This is a GitHub alert.

> [!WARNING]
> This one should be styled differently.

## Math

Inline math: $e^{i\pi} + 1 = 0$.

$$
\int_0^1 x^2 \, dx = \frac{1}{3}
$$

## Mermaid

```mermaid
flowchart TD
  A[Markdown] --> B[markdown-it]
  B --> C{Mermaid?}
  C -->|yes| D[Sandboxed iframe]
  C -->|no| E[Plain code]
```

## Graphviz

```dot
digraph G {
  rankdir=LR;
  zorgon -> markdown [label="render"];
  markdown -> svg [label="layout"];
}
```

## Code

```rust
fn main() {
    println!("hello from zorgon");
}
```

## Images

![local pixel](assets/pixel.png)

## Safety fixtures

<script>alert("script should not run")</script>

<img src="x" onerror="alert('onerror')">

[bad link](javascript:alert(1))

<iframe src="https://example.com"></iframe>

<div style="background: url(https://example.com/tracker)">styled</div>

## Nested structures

1. item
   - nested
     - deeper

> quote
> > nested quote
