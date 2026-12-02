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
  detail: string;
  kind: CompletionKind;
}

export interface CommandSpec {
  name: string;
  usage: string;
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

const BOOLEAN_VALUES = ["true", "false"];

export const COMMANDS: CommandSpec[] = [
  {
    name: "open",
    usage: "open [path]",
    description: "Open a file (dialog without a path)",
  },
  {
    name: "reload",
    usage: "reload",
    description: "Re-read the file",
  },
  {
    name: "zoom",
    usage: "zoom PERCENT",
    description: "Set the zoom percentage",
  },
  {
    name: "search",
    usage: "search [text]",
    description: "Search the document",
  },
  {
    name: "toc",
    usage: "toc",
    description: "Toggle the table of contents",
  },
  {
    name: "theme",
    usage: "theme NAME",
    description: "Switch Base16 theme",
  },
  {
    name: "set",
    usage: "set KEY=VALUE",
    description: "Change a setting at runtime",
  },
  {
    name: "help",
    usage: "help",
    description: "Show the keyboard reference",
  },
  {
    name: "version",
    usage: "version",
    description: "Show the Zorgon version",
  },
  {
    name: "quit",
    usage: "quit",
    description: "Close this window",
  },
];

export const SETTINGS: SettingSpec[] = [
  { name: "theme", description: "Base16 theme or auto" },
  { name: "font_size", description: "Body font size in pixels" },
  { name: "mono_size", description: "Code font size in pixels" },
  { name: "line_height", description: "Line height multiplier" },
  { name: "max_width", description: "Maximum content width in pixels" },
  { name: "font_family", description: "Body font family" },
  { name: "mono_font", description: "Monospace font family" },
  { name: "zoom", description: "Zoom percentage or factor" },
  { name: "statusline", description: "Show the status line", values: BOOLEAN_VALUES },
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

function matchesPrefix(value: string, prefix: string): boolean {
  return value.toLowerCase().startsWith(prefix.toLowerCase());
}

function matchesTheme(value: string, prefix: string): boolean {
  const wanted = prefix.toLowerCase();
  const name = value.toLowerCase();
  return name.startsWith(wanted) || name.replace(/^base16-/, "").startsWith(wanted);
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
  return COMMANDS.filter((command) => matchesPrefix(command.name, token)).map(
    (command) => ({
      value: `${command.name} `,
      label: `:${command.usage}`,
      detail: command.description,
      kind: "command",
    }),
  );
}

function themeItems(token: string, themes: string[]): CompletionItem[] {
  return themeNames(themes)
    .filter((name) => matchesTheme(name, token))
    .map((name) => ({
      value: name,
      label: name,
      detail:
        name === "auto"
          ? "Follow the system light/dark preference"
          : "Base16 theme",
      kind: "theme",
    }));
}

function settingItems(token: string): CompletionItem[] {
  return SETTINGS.filter((setting) => matchesPrefix(setting.name, token)).map(
    (setting) => ({
      value: `${setting.name}=`,
      label: setting.name,
      detail: setting.description,
      kind: "setting",
    }),
  );
}

function valueItems(query: CompletionQuery, themes: string[]): CompletionItem[] {
  if (!query.setting) return [];
  const setting = SETTINGS.find((item) => item.name === query.setting);
  if (!setting) return [];

  const values =
    query.setting === "theme" ? themeNames(themes) : (setting.values ?? []);

  return values
    .filter((value) =>
      query.setting === "theme"
        ? matchesTheme(value, query.token)
        : matchesPrefix(value, query.token),
    )
    .map((value) => ({
      value,
      label: value,
      detail: setting.description,
      kind: "value",
    }));
}

function fileItems(paths: PathEntry[]): CompletionItem[] {
  return paths.map((entry) => ({
    value: entry.replacement,
    label: entry.directory ? `${entry.name}/` : entry.name,
    detail: entry.directory ? "Directory" : "File",
    kind: entry.directory ? "directory" : "file",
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
      return fileItems(paths);
    case "setting":
      return settingItems(query.token);
    case "value":
      return valueItems(query, themes);
    case "none":
      return [];
  }
}
