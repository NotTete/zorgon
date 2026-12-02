import type { GraphvizTheme, Theme, ThemeFile } from "./types";

export const BASE16_KEYS = [
  "base00",
  "base01",
  "base02",
  "base03",
  "base04",
  "base05",
  "base06",
  "base07",
  "base08",
  "base09",
  "base0A",
  "base0B",
  "base0C",
  "base0D",
  "base0E",
  "base0F",
] as const;

type Base16Key = (typeof BASE16_KEYS)[number];
type Base16Colors = Record<Base16Key, string>;

const BUILTIN: Array<{ name: string; dark: boolean; colors: Base16Colors }> = [
  {
    name: "base16-default-dark",
    dark: true,
    colors: {
      base00: "#181818",
      base01: "#282828",
      base02: "#383838",
      base03: "#585858",
      base04: "#b8b8b8",
      base05: "#d8d8d8",
      base06: "#e8e8e8",
      base07: "#f8f8f8",
      base08: "#ab4642",
      base09: "#dc9656",
      base0A: "#f7ca88",
      base0B: "#a1b56c",
      base0C: "#86c1b9",
      base0D: "#7cafc2",
      base0E: "#ba8baf",
      base0F: "#a16946",
    },
  },
  {
    name: "base16-default-light",
    dark: false,
    colors: {
      base00: "#f8f8f8",
      base01: "#e8e8e8",
      base02: "#d8d8d8",
      base03: "#b8b8b8",
      base04: "#585858",
      base05: "#383838",
      base06: "#282828",
      base07: "#181818",
      base08: "#ab4642",
      base09: "#dc9656",
      base0A: "#f7ca88",
      base0B: "#a1b56c",
      base0C: "#86c1b9",
      base0D: "#7cafc2",
      base0E: "#ba8baf",
      base0F: "#a16946",
    },
  },
  {
    name: "base16-gruvbox-dark-hard",
    dark: true,
    colors: {
      base00: "#1d2021",
      base01: "#3c3836",
      base02: "#504945",
      base03: "#665c54",
      base04: "#bdae93",
      base05: "#d5c4a1",
      base06: "#ebdbb2",
      base07: "#fbf1c7",
      base08: "#fb4934",
      base09: "#fe8019",
      base0A: "#fabd2f",
      base0B: "#b8bb26",
      base0C: "#8ec07c",
      base0D: "#83a598",
      base0E: "#d3869b",
      base0F: "#d65d0e",
    },
  },
  {
    name: "base16-solarized-dark",
    dark: true,
    colors: {
      base00: "#002b36",
      base01: "#073642",
      base02: "#586e75",
      base03: "#657b83",
      base04: "#839496",
      base05: "#93a1a1",
      base06: "#eee8d5",
      base07: "#fdf6e3",
      base08: "#dc322f",
      base09: "#cb4b16",
      base0A: "#b58900",
      base0B: "#859900",
      base0C: "#2aa198",
      base0D: "#268bd2",
      base0E: "#6c71c4",
      base0F: "#d33682",
    },
  },
  {
    name: "base16-nord",
    dark: true,
    colors: {
      base00: "#2e3440",
      base01: "#3b4252",
      base02: "#434c5e",
      base03: "#4c566a",
      base04: "#d8dee9",
      base05: "#e5e9f0",
      base06: "#eceff4",
      base07: "#8fbcbb",
      base08: "#bf616a",
      base09: "#d08770",
      base0A: "#ebcb8b",
      base0B: "#a3be8c",
      base0C: "#88c0d0",
      base0D: "#81a1c1",
      base0E: "#b48ead",
      base0F: "#5e81ac",
    },
  },
  {
    name: "base16-catppuccin-mocha",
    dark: true,
    colors: {
      base00: "#1e1e2e",
      base01: "#181825",
      base02: "#313244",
      base03: "#45475a",
      base04: "#585b70",
      base05: "#cdd6f4",
      base06: "#f5e0dc",
      base07: "#b4befe",
      base08: "#f38ba8",
      base09: "#fab387",
      base0A: "#f9e2af",
      base0B: "#a6e3a1",
      base0C: "#94e2d5",
      base0D: "#89b4fa",
      base0E: "#cba6f7",
      base0F: "#f2cdcd",
    },
  },
];

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function normalizeHex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let hex = value.trim();
  if (!hex.startsWith("#")) hex = `#${hex}`;
  if (/^#[0-9a-fA-F]{6}$/.test(hex)) return hex.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(hex)) {
    return `#${hex
      .slice(1)
      .split("")
      .map((c) => c + c)
      .join("")}`.toLowerCase();
  }
  return null;
}

export function makeTheme(name: string, colors: Base16Colors, dark?: boolean): Theme {
  return {
    name,
    ...colors,
    dark: dark ?? luminance(colors.base00) < 0.5,
  };
}

export const builtinThemes: Theme[] = BUILTIN.map((t) =>
  makeTheme(t.name, t.colors, t.dark),
);

export async function parseUserTheme(
  content: string,
  name: string,
): Promise<Theme> {
  const { load } = await import("js-yaml");
  const raw = load(content);
  if (!raw || typeof raw !== "object") {
    throw new Error(`Theme ${name} is not a YAML mapping`);
  }
  const doc = raw as Record<string, unknown>;
  const colors = {} as Base16Colors;
  for (const key of BASE16_KEYS) {
    const value = normalizeHex(doc[key]);
    if (!value) {
      throw new Error(`Theme ${name} is missing a valid ${key}`);
    }
    colors[key] = value;
  }
  const variant = typeof doc.variant === "string" ? doc.variant.toLowerCase() : null;
  const dark = variant === "dark" ? true : variant === "light" ? false : undefined;
  return makeTheme(name, colors, dark);
}

export async function loadThemes(files: ThemeFile[]): Promise<Theme[]> {
  const byName = new Map<string, Theme>();
  for (const theme of builtinThemes) byName.set(theme.name, theme);
  for (const file of files) {
    try {
      const theme = await parseUserTheme(file.content, file.name);
      byName.set(theme.name, theme);
    } catch (err) {
      console.warn(`zorgon: ignoring theme ${file.name}:`, err);
    }
  }
  return [...byName.values()];
}

export function automaticThemeName(dark: boolean): string {
  return dark ? "base16-default-dark" : "base16-default-light";
}

export function prefersDark(): boolean {
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true;
}

export function findTheme(name: string, themes: Theme[]): Theme {
  const wanted = name === "auto" ? automaticThemeName(prefersDark()) : name;
  return (
    themes.find((t) => t.name === wanted) ??
    themes.find((t) => t.name === automaticThemeName(prefersDark())) ??
    builtinThemes[0]
  );
}

export interface CssVariables {
  [key: string]: string;
}

export function themeVariables(theme: Theme): CssVariables {
  const b = theme.base00.toLowerCase();
  const light = luminance(b) > 0.5;
  const vars: CssVariables = {
    "--base00": theme.base00,
    "--base01": theme.base01,
    "--base02": theme.base02,
    "--base03": theme.base03,
    "--base04": theme.base04,
    "--base05": theme.base05,
    "--base06": theme.base06,
    "--base07": theme.base07,
    "--base08": theme.base08,
    "--base09": theme.base09,
    "--base0A": theme.base0A,
    "--base0B": theme.base0B,
    "--base0C": theme.base0C,
    "--base0D": theme.base0D,
    "--base0E": theme.base0E,
    "--base0F": theme.base0F,

    "--bg": theme.base00,
    "--surface": theme.base01,
    "--selection": theme.base02,
    "--text-selection-bg": `rgba(${hexToRgb(theme.base0D).join(", ")}, 0.58)`,
    "--text-selection-fg": theme.base05,
    "--muted": theme.base03,
    "--subtle": theme.base04,
    "--fg": theme.base05,
    "--bright": theme.base06,
    "--inverse": theme.base07,
    "--red": theme.base08,
    "--orange": theme.base09,
    "--yellow": theme.base0A,
    "--green": theme.base0B,
    "--cyan": theme.base0C,
    "--blue": theme.base0D,
    "--purple": theme.base0E,
    "--brown": theme.base0F,

    "--border": theme.base02,
    "--code-bg": theme.base01,
    "--link": theme.base0D,
    "--accent": theme.base0D,
    "--status-bg": theme.base01,
    "--overlay-bg": light ? "rgba(248,248,248,0.94)" : "rgba(24,24,24,0.94)",

    "--bgColor-default": theme.base00,
    "--bgColor-muted": theme.base01,
    "--bgColor-neutral-muted": theme.base02,
    "--bgColor-attention-muted": theme.base02,
    "--bgColor-danger-muted": theme.base02,
    "--fgColor-default": theme.base05,
    "--fgColor-muted": theme.base04,
    "--fgColor-accent": theme.base0D,
    "--fgColor-danger": theme.base08,
    "--fgColor-attention": theme.base0A,
    "--fgColor-success": theme.base0B,
    "--fgColor-done": theme.base0E,
    "--borderColor-default": theme.base02,
    "--borderColor-muted": theme.base02,
    "--borderColor-neutral-muted": theme.base02,
    "--borderColor-accent-emphasis": theme.base0D,
    "--borderColor-danger-emphasis": theme.base08,
    "--borderColor-attention-emphasis": theme.base0A,
    "--borderColor-success-emphasis": theme.base0B,
    "--borderColor-done-emphasis": theme.base0E,
    "--focus-outlineColor": theme.base0D,

    "--color-prettylights-syntax-comment": theme.base03,
    "--color-prettylights-syntax-constant": theme.base09,
    "--color-prettylights-syntax-entity": theme.base0D,
    "--color-prettylights-syntax-storage-modifier-import": theme.base05,
    "--color-prettylights-syntax-entity-tag": theme.base0B,
    "--color-prettylights-syntax-keyword": theme.base0E,
    "--color-prettylights-syntax-string": theme.base0B,
    "--color-prettylights-syntax-variable": theme.base08,
    "--color-prettylights-syntax-brackethighlighter-unmatched": theme.base08,
    "--color-prettylights-syntax-invalid-illegal-text": theme.base08,
    "--color-prettylights-syntax-invalid-illegal-bg": theme.base02,
    "--color-prettylights-syntax-carriage-return-text": theme.base00,
    "--color-prettylights-syntax-carriage-return-bg": theme.base08,
    "--color-prettylights-syntax-string-regexp": theme.base0C,
    "--color-prettylights-syntax-markup-list": theme.base0E,
    "--color-prettylights-syntax-markup-heading": theme.base0D,
    "--color-prettylights-syntax-markup-italic": theme.base05,
    "--color-prettylights-syntax-markup-bold": theme.base06,
    "--color-prettylights-syntax-markup-deleted-text": theme.base08,
    "--color-prettylights-syntax-markup-inserted-text": theme.base0B,
    "--color-prettylights-syntax-markup-changed-text": theme.base09,
    "--color-prettylights-syntax-markup-ignored-text": theme.base04,
  };
  return vars;
}

export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): void {
  const vars = themeVariables(theme);
  for (const [key, value] of Object.entries(vars)) {
    root.style.setProperty(key, value);
  }
  root.dataset.theme = theme.name;
  root.style.colorScheme = theme.dark ? "dark" : "light";
}

export function mermaidThemeVariables(theme: Theme): Record<string, string> {
  return {
    darkMode: theme.dark ? "true" : "false",
    background: theme.base00,
    primaryColor: theme.base01,
    primaryTextColor: theme.base05,
    primaryBorderColor: theme.base03,
    lineColor: theme.base03,
    secondaryColor: theme.base01,
    tertiaryColor: theme.base00,
    textColor: theme.base05,
    mainBkg: theme.base01,
    nodeBorder: theme.base03,
    clusterBkg: theme.base00,
    clusterBorder: theme.base02,
    titleColor: theme.base05,
    edgeLabelBackground: theme.base00,
    actorBkg: theme.base01,
    actorBorder: theme.base03,
    actorTextColor: theme.base05,
    actorLineColor: theme.base03,
    signalColor: theme.base05,
    signalTextColor: theme.base05,
    noteBkgColor: theme.base02,
    noteTextColor: theme.base05,
    noteBorderColor: theme.base03,
    labelBoxBkgColor: theme.base01,
    labelBoxBorderColor: theme.base03,
    labelTextColor: theme.base05,
    loopTextColor: theme.base05,
    activationBkgColor: theme.base02,
    activationBorderColor: theme.base0D,
    sequenceNumberColor: theme.base00,
    pie1: theme.base08,
    pie2: theme.base09,
    pie3: theme.base0A,
    pie4: theme.base0B,
    pie5: theme.base0C,
    pie6: theme.base0D,
    pie7: theme.base0E,
    pie8: theme.base0F,
  };
}

export function graphvizTheme(theme: Theme): GraphvizTheme {
  return {
    bg: theme.base00,
    surface: theme.base01,
    fg: theme.base05,
    node: theme.base0D,
    edge: theme.base03,
  };
}
