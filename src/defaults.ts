import type { Config } from "./types";

export const defaultConfig: Config = {
  ui: {
    theme: "auto",
    font_family: "Inter",
    font_size: 16,
    line_height: 1.6,
    max_width: 900,
    mono_font: "JetBrainsMono Nerd Font",
    mono_size: 14,
    zoom: 1,
    statusline: true,
    single_instance_reuse: false,
    watch: true,
  },
  security: {
    allow_html: false,
    remote_images: "ask",
    max_document_bytes: 10 * 1024 * 1024,
    max_image_bytes: 20 * 1024 * 1024,
    max_diagrams: 50,
    max_diagram_bytes: 100 * 1024,
    diagram_timeout_ms: 5000,
    allowed_roots: [],
  },
  markdown: {
    math: true,
    mermaid: true,
    graphviz: true,
    frontmatter: "hide",
  },
  keys: {},
};
