# Diagrams

```mermaid
flowchart TD
  A[Markdown] --> B[markdown-it]
  B --> C{Mermaid?}
  C -->|yes| D[Sandboxed iframe]
  C -->|no| E[Plain code]
```

```dot
digraph G {
  rankdir=LR;
  mdview -> markdown [label="render"];
  markdown -> svg [label="layout"];
}
```

## After diagrams

Text below the diagrams.
