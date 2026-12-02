export interface UiConfig {
  theme: string;
  font_family: string;
  font_size: number;
  line_height: number;
  max_width: number;
  mono_font: string;
  mono_size: number;
  zoom: number;
  statusline: boolean;
  single_instance_reuse: boolean;
  watch: boolean;
}

export type RemoteImagesPolicy = "ask" | "allow" | "block";
export type FrontmatterMode = "hide" | "table" | "code";

export interface SecurityConfig {
  allow_html: boolean;
  remote_images: RemoteImagesPolicy;
  max_document_bytes: number;
  max_image_bytes: number;
  max_diagrams: number;
  max_diagram_bytes: number;
  diagram_timeout_ms: number;
  allowed_roots: string[];
}

export interface MarkdownConfig {
  math: boolean;
  mermaid: boolean;
  graphviz: boolean;
  frontmatter: FrontmatterMode;
}

export interface Config {
  ui: UiConfig;
  security: SecurityConfig;
  markdown: MarkdownConfig;
  keys: Record<string, string[]>;
}

export interface DocumentData {
  path: string | null;
  name: string;
  dir: string | null;
  content: string;
  modified: number | null;
  size: number;
  fromStdin: boolean;
}

export interface DocumentInfo {
  modified: number | null;
  size: number;
}

export interface ThemeFile {
  name: string;
  content: string;
}

export interface Bootstrap {
  config: Config;
  document: DocumentData | null;
  error: string | null;
  warning: string | null;
  configPath: string;
  userThemes: ThemeFile[];
  diagramUrl: string;
  version: string;
}

export type LinkKind =
  | "anchor"
  | "document"
  | "file"
  | "directory"
  | "external";

export interface LinkResolution {
  kind: LinkKind;
  path: string | null;
  hash: string;
  href: string;
}

export interface Theme {
  name: string;
  base00: string;
  base01: string;
  base02: string;
  base03: string;
  base04: string;
  base05: string;
  base06: string;
  base07: string;
  base08: string;
  base09: string;
  base0A: string;
  base0B: string;
  base0C: string;
  base0D: string;
  base0E: string;
  base0F: string;
  dark: boolean;
}

export type DiagramKind = "mermaid" | "graphviz";

export interface DiagramSpec {
  id: number;
  kind: DiagramKind;
  source: string;
}

export interface RenderResult {
  html: string;
  diagrams: DiagramSpec[];
  diagramLimitHit: boolean;
  mathMarker: string;
}

export interface GraphvizTheme {
  bg: string;
  surface: string;
  fg: string;
  node: string;
  edge: string;
}
