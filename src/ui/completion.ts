export type CompletionKind =
  | "command"
  | "theme"
  | "file"
  | "directory"
  | "setting"
  | "value";

export interface CompletionItem {
  /** Text inserted in place of the token being completed. */
  value: string;
  label: string;
  /** Small gray argument placeholder for commands that take one. */
  argument?: string;
  detail: string;
  kind: CompletionKind;
}

export interface CommandSpec {
  name: string;
  argument?: string;
  description: string;
}

export interface SettingSpec {
  name: string;
  description: string;
  values?: string[];
}

export interface PathEntry {
  name: string;
  replacement: string;
  directory: boolean;
}

export type CompletionMode =
  | "command"
  | "theme"
  | "open"
  | "setting"
  | "value"
  | "none";

export interface CompletionQuery {
  mode: CompletionMode;
  /** The text being completed, without the command name. */
  token: string;
  /** Index in the command line where the replacement starts. */
  start: number;
  setting?: string;
}

export const MAX_COMPLETIONS = 3;

const BOOLEAN_VALUES = ["true", "false"];

const COMMANDS: CommandSpec[] = [
  { name: "open", argument: "path", description: "Open a file" },
  { name: "theme", argument: "name", description: "Switch Base16 theme" },
  { name: "set", argument: "key=value", description: "Change a setting at runtime" },
  { name: "search", argument: "text", description: "Search the document" },
  { name: "toc", description: "Toggle the table of contents" },
  { name: "reload", description: "Re-read the file" },
  { name: "help", description: "Show the keyboard reference" },
  { name: "version", description: "Show the Zorgon version" },
  { name: "zoom", argument: "percent", description: "Set zoom percentage" },
  { name: "quit", description: "Close this window" },
];

const SETTINGS: SettingSpec[] = [
  { name: "theme", description: "Base16 theme or auto" },
  { name: "font_size", description: "Body font size in pixels" },
  { name: "mono_size", description: "Code font size in pixels" },
  { name: "line_height", description: "Line height multiplier" },
  { name: "max_width", description: "Maximum content width in pixels" },
  { name: "font_family", description: "Body font family" },
  { name: "mono_font", description: "Monospace font family" },
  { name: "zoom", description: "Zoom percentage or factor" },
  {
    name: "statusline",
    description: "Show the status line",
    values: BOOLEAN_VALUES,
  },
  {
    name: "remote_images",
    description: "Remote image policy",
    values: ["ask", "allow", "block"],
  },
  {
    name: "allow_html",
    description: "Render sanitized raw HTML",
    values: BOOLEAN_VALUES,
  },
  { name: "math", description: "Render KaTeX math", values: BOOLEAN_VALUES },
  {
    name: "mermaid",
    description: "Render Mermaid diagrams",
    values: BOOLEAN_VALUES,
  },
  {
    name: "graphviz",
    description: "Render Graphviz diagrams",
    values: BOOLEAN_VALUES,
  },
  {
    name: "frontmatter",
    description: "Frontmatter display mode",
    values: ["hide", "table", "code"],
  },
  {
    name: "watch",
    description: "Reload when the file changes",
    values: BOOLEAN_VALUES,
  },
];

function themeNames(themes: string[]): string[] {
  return [...new Set(["auto", ...themes])];
}

/**
 * Score a subsequence match. Higher is better; null means the query does not
 * match. Consecutive characters and word boundaries are rewarded.
 */
export function fuzzyScore(query: string, target: string): number | null {
  const wanted = query.toLowerCase();
  const value = target.toLowerCase();
  if (!wanted) return 0;

  let score = 0;
  let from = 0;
  let previous = -2;
  for (const char of wanted) {
    const found = value.indexOf(char, from);
    if (found < 0) return null;
    score -= found - from;
    if (found === previous + 1) score += 8;
    if (found === 0 || /[/_.\- ]/.test(value[found - 1] ?? "")) score += 6;
    previous = found;
    from = found + 1;
  }
  return score - (value.length - wanted.length) * 0.1;
}

function ranked<T>(
  items: T[],
  query: string,
  target: (item: T) => string,
): T[] {
  if (!query) return items;
  return items
    .map((item) => ({ item, score: fuzzyScore(query, target(item)) }))
    .filter(
      (entry): entry is { item: T; score: number } => entry.score !== null,
    )
    .sort(
      (a, b) =>
        b.score - a.score ||
        target(a.item).length - target(b.item).length ||
        target(a.item).localeCompare(target(b.item)),
    )
    .map((entry) => entry.item);
}

/**
 * Split a command line into the token that should be completed and the range
 * that a completion replaces. The command bar shows the ":" prompt itself, but
 * a colon pasted into the input is tolerated and kept.
 */
export function parseCompletionInput(input: string): CompletionQuery {
  const colon = input.startsWith(":") ? 1 : 0;
  const body = input.slice(colon);
  const lead = body.length - body.trimStart().length;
  const trimmed = body.slice(lead);
  const commandStart = colon + lead;
  const space = trimmed.search(/\s/);

  if (space < 0) {
    return { mode: "command", token: trimmed, start: commandStart };
  }

  const command = trimmed.slice(0, space);
  const rest = trimmed.slice(space + 1);
  const argLead = rest.length - rest.trimStart().length;
  const argument = rest.slice(argLead).trimEnd();
  const start = commandStart + space + 1 + argLead;

  switch (command) {
    case "open":
      return { mode: "open", token: argument, start };
    case "theme":
      return { mode: "theme", token: argument, start };
    case "set": {
      const equals = argument.indexOf("=");
      if (equals < 0) {
        return { mode: "setting", token: argument, start };
      }
      const rawValue = argument.slice(equals + 1);
      const valueLead = rawValue.length - rawValue.trimStart().length;
      return {
        mode: "value",
        token: rawValue.trim(),
        start: start + equals + 1 + valueLead,
        setting: argument.slice(0, equals).trim(),
      };
    }
    default:
      return { mode: "none", token: argument, start };
  }
}

function commandItems(token: string): CompletionItem[] {
  return ranked(COMMANDS, token, (command) => command.name)
    .slice(0, MAX_COMPLETIONS)
    .map((command) => ({
      value: `${command.name} `,
      label: `:${command.name}`,
      argument: command.argument,
      detail: command.description,
      kind: "command" as const,
    }));
}

function themeItems(token: string, themes: string[]): CompletionItem[] {
  return ranked(themeNames(themes), token, (name) => name)
    .slice(0, MAX_COMPLETIONS)
    .map((name) => ({
      value: name,
      label: name,
      detail:
        name === "auto"
          ? "Follow the system light/dark preference"
          : "Base16 theme",
      kind: "theme" as const,
    }));
}

function settingItems(token: string): CompletionItem[] {
  return ranked(SETTINGS, token, (setting) => setting.name)
    .slice(0, MAX_COMPLETIONS)
    .map((setting) => ({
      value: `${setting.name}=`,
      label: setting.name,
      detail: setting.description,
      kind: "setting" as const,
    }));
}

function valueItems(query: CompletionQuery, themes: string[]): CompletionItem[] {
  if (!query.setting) return [];
  const setting = SETTINGS.find((item) => item.name === query.setting);
  if (!setting) return [];

  const values =
    query.setting === "theme" ? themeNames(themes) : (setting.values ?? []);

  return ranked(values, query.token, (value) => value)
    .slice(0, MAX_COMPLETIONS)
    .map((value) => ({
      value,
      label: value,
      detail: setting.description,
      kind: "value" as const,
    }));
}

function fileItems(paths: PathEntry[], token: string): CompletionItem[] {
  const slash = token.lastIndexOf("/");
  const query = slash >= 0 ? token.slice(slash + 1) : token;
  return ranked(paths, query, (entry) => entry.name)
    .slice(0, MAX_COMPLETIONS)
    .map((entry) => ({
      value: entry.replacement,
      label: entry.directory ? `${entry.name}/` : entry.name,
      detail: entry.directory ? "Directory" : "File",
      kind: entry.directory ? ("directory" as const) : ("file" as const),
    }));
}

export function buildCompletions(
  query: CompletionQuery,
  themes: string[] = [],
  paths: PathEntry[] = [],
): CompletionItem[] {
  switch (query.mode) {
    case "command":
      return commandItems(query.token);
    case "theme":
      return themeItems(query.token, themes);
    case "open":
      return fileItems(paths, query.token);
    case "setting":
      return settingItems(query.token);
    case "value":
      return valueItems(query, themes);
    case "none":
      return [];
  }
}

/**
 * Whether the command line can run as-is. Incomplete lines make Enter accept
 * the highlighted completion instead.
 */
export function isCompletionComplete(
  query: CompletionQuery,
  themes: string[] = [],
  paths: PathEntry[] = [],
): boolean {
  switch (query.mode) {
    case "command":
      return (
        query.token === "q" ||
        COMMANDS.some((command) => command.name === query.token)
      );
    case "theme":
      return query.token === "" || themeNames(themes).includes(query.token);
    case "open":
      return (
        query.token === "" ||
        paths.some(
          (entry) => !entry.directory && entry.replacement === query.token,
        )
      );
    case "setting":
      return false;
    case "value": {
      if (!query.setting) return true;
      const setting = SETTINGS.find((item) => item.name === query.setting);
      if (!setting) return true;
      const values =
        query.setting === "theme" ? themeNames(themes) : (setting.values ?? []);
      return values.length === 0 || values.includes(query.token);
    }
    case "none":
      return true;
  }
}