import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";

import "github-markdown-css/github-markdown.css";
import "katex/dist/katex.min.css";
import "./styles/main.css";

import { defaultConfig } from "./defaults";
import { enhanceContent } from "./renderer/enhance";
import { DiagramRenderer } from "./renderer/diagrams";
import { renderMarkdown } from "./renderer/markdown";
import { sanitizeHtml } from "./renderer/sanitize";
import { applyTheme, builtinThemes, findTheme, loadThemes } from "./themes";
import type {
  Bootstrap,
  Config,
  DocumentData,
  LinkResolution,
  Theme,
} from "./types";
import {
  buildCompletions,
  parseCompletionInput,
  type CompletionItem,
  type CompletionMode,
  type PathEntry,
} from "./ui/completion";
import { Lightbox } from "./ui/lightbox";
import { isEditableTarget, Keymap } from "./ui/keymap";
import { Search } from "./ui/search";
import { Statusline } from "./ui/statusline";
import { Toc } from "./ui/toc";
import { clamp, joinPosixPath } from "./util";

function el<T extends HTMLElement>(selector: string): T {
  const node = document.querySelector<T>(selector);
  if (!node) throw new Error(`Missing element: ${selector}`);
  return node;
}

if ("scrollRestoration" in window.history) {
  window.history.scrollRestoration = "manual";
}

const content = el<HTMLElement>("#content");
const banner = el<HTMLElement>("#banner");
const bannerText = el<HTMLElement>("#banner-text");
const bannerClose = el<HTMLButtonElement>("#banner-close");
const tocPanel = el<HTMLElement>("#toc");
const tocNav = el<HTMLElement>("#toc-nav");
const searchBar = el<HTMLElement>("#search-bar");
const searchInput = el<HTMLInputElement>("#search-input");
const searchCount = el<HTMLElement>("#search-count");
const commandBar = el<HTMLElement>("#command-bar");
const commandInput = el<HTMLInputElement>("#command-input");
const commandSuggestions = el<HTMLElement>("#command-suggestions");
const helpPanel = el<HTMLElement>("#help");
const lightboxOverlay = el<HTMLElement>("#lightbox");
const lightboxImage = el<HTMLImageElement>("#lightbox-img");
const statusline = new Statusline();

let config: Config = structuredClone(defaultConfig);
let themes: Theme[] = builtinThemes;
let theme: Theme = builtinThemes[0];
let configPath = "~/.config/zorgon/config.toml";
let appVersion = "0.1.0";
let diagramUrl = "diagram.html";

const toc = new Toc({
  content,
  panel: tocPanel,
  nav: tocNav,
  onNavigate: (id) => {
    toc.scrollToHeading(id);
    setCurrentHash(id);
  },
});

const search = new Search(content, (state) => {
  statusline.setSearch(state.current, state.total);
  searchCount.textContent =
    state.total > 0
      ? `${state.current + 1}/${state.total}`
      : state.query
        ? "0/0"
        : "";
});

const lightbox = new Lightbox(lightboxOverlay, lightboxImage);
let keymap: Keymap | null = null;
let diagramRenderer: DiagramRenderer | null = null;
let currentDoc: DocumentData | null = null;

let suggestionItems: CompletionItem[] = [];
let suggestionIndex = 0;
let suggestionNavigated = false;
let suggestionMode: CompletionMode | "" = "";
let suggestionTimer = 0;
let suggestionSeq = 0;

const SUGGESTION_KIND_LABELS: Record<CompletionItem["kind"], string> = {
  command: "cmd",
  theme: "theme",
  file: "file",
  directory: "dir",
  setting: "set",
  value: "value",
};

interface HistoryEntry {
  doc: DocumentData | null;
  hash: string;
  scrollY: number;
}

const history: HistoryEntry[] = [];
let historyIndex = -1;

interface PreserveScroll {
  heading: string | null;
  ratio: number;
}

interface DisplayOptions {
  recordHistory: boolean;
  hash?: string;
  scrollY?: number;
  preserve?: PreserveScroll;
}

function inTauri(): boolean {
  return "__TAURI_INTERNALS__" in window;
}

function setWindowTitle(title: string): void {
  if (!inTauri()) {
    document.title = title;
    return;
  }
  void getCurrentWindow()
    .setTitle(title)
    .catch(() => undefined);
}

function showBanner(message: string, error = false): void {
  bannerText.textContent = message;
  banner.classList.toggle("banner-error", error);
  banner.classList.toggle("banner-warning", !error);
  banner.hidden = false;
}

function hideBanner(): void {
  banner.hidden = true;
}

function fontStack(primary: string, fallback: string): string {
  return primary.trim() ? `${primary}, ${fallback}` : fallback;
}

function applyTypography(): void {
  const root = document.documentElement;
  const zoom = clamp(config.ui.zoom, 0.5, 4);
  root.style.setProperty(
    "--font-family",
    fontStack(
      config.ui.font_family,
      "system-ui, -apple-system, 'Segoe UI', sans-serif",
    ),
  );
  root.style.setProperty(
    "--mono-font",
    fontStack(
      config.ui.mono_font,
      "'JetBrains Mono', 'Fira Code', ui-monospace, monospace",
    ),
  );
  root.style.setProperty("--font-size", `${config.ui.font_size * zoom}px`);
  root.style.setProperty("--mono-size", `${config.ui.mono_size * zoom}px`);
  root.style.setProperty("--line-height", String(config.ui.line_height));
  root.style.setProperty("--max-width", `${config.ui.max_width * zoom}px`);
  root.style.setProperty("--zoom", String(zoom));
  statusline.setZoom(zoom);
  statusline.setVisible(config.ui.statusline);
}

function captureScroll(): PreserveScroll {
  const max = Math.max(
    1,
    document.documentElement.scrollHeight - window.innerHeight,
  );
  return {
    heading: toc.nearestHeadingId(),
    ratio: clamp(window.scrollY / max, 0, 1),
  };
}

function restoreScroll(preserve: PreserveScroll): void {
  const apply = (): void => {
    if (preserve.heading && toc.scrollToHeading(preserve.heading)) return;
    const max = Math.max(
      0,
      document.documentElement.scrollHeight - window.innerHeight,
    );
    window.scrollTo(0, max * preserve.ratio);
  };
  apply();
  requestAnimationFrame(apply);
}

function scrollToHash(hash: string): void {
  if (!hash) {
    window.scrollTo(0, 0);
    return;
  }
  let decoded = hash;
  try {
    decoded = decodeURIComponent(hash);
  } catch {
    // keep raw
  }
  if (toc.scrollToHeading(decoded)) return;
  const target = document.getElementById(decoded);
  if (target) {
    const top = window.scrollY + target.getBoundingClientRect().top - 16;
    window.scrollTo({ top });
  }
}

function setCurrentHash(hash: string): void {
  if (historyIndex >= 0) history[historyIndex].hash = hash;
}

function pushHistory(doc: DocumentData | null, hash: string): void {
  history.splice(historyIndex + 1);
  history.push({ doc, hash, scrollY: window.scrollY });
  if (history.length > 50) history.shift();
  historyIndex = history.length - 1;
}

function saveCurrentScroll(): void {
  if (historyIndex >= 0) history[historyIndex].scrollY = window.scrollY;
}

function updateWatch(doc: DocumentData | null): void {
  if (!inTauri()) return;
  const path = config.ui.watch && doc?.path ? doc.path : null;
  void invoke("set_watch", { path }).catch((err) => {
    console.warn("zorgon: could not configure watcher", err);
  });
}

function setWatchForCurrent(): void {
  updateWatch(currentDoc);
}

function welcomeMarkdown(): string {
  return `# Zorgon

A fast, minimal, read-only Markdown viewer.

**Version ${appVersion}** · config: \`${configPath}\`

## Open a document

\`\`\`bash
zorgon README.md
zorgon --watch README.md
zorgon --theme base16-gruvbox-dark-hard README.md
zorgon - < notes.md
\`\`\`

Inside the viewer, press \`:\` and run \`open\`, or drop a Markdown file on the window.

## Navigation

| key | action |
|---|---|
| \`j\` / \`k\` | scroll line |
| \`Ctrl+d\` / \`Ctrl+u\` | half page |
| \`gg\` / \`G\` | top / bottom |
| \`{\` / \`}\` | previous / next heading |
| \`/\` | search |
| \`n\` / \`N\` | next / previous match |
| \`Tab\` | table of contents |
| \`:\` | command bar |
| \`r\` | reload |
| \`q\` | quit |
| \`?\` | help |

Counts work like Vim: \`5j\`, \`3G\`.

## Commands

\`\`\`text
:open [path]        open a file (dialog without a path)
:reload             re-read the file
:zoom 125           set zoom percentage
:theme NAME         switch Base16 theme
:set font_size=18   change a setting at runtime
:toc                toggle the table of contents
:help               show keys
:quit               close this window
\`\`\`

The command bar completes commands, paths after \`open\`, themes after
\`theme\`, and settings after \`set\`. Press \`Tab\` to accept a suggestion.

## Security

Raw HTML is disabled by default. Documents never execute JavaScript in the main
page; Mermaid runs in a sandboxed, separate-origin iframe. Local images are
served through a path-validated \`zorgon://\` protocol, and remote images follow
the configured policy (\`ask\` by default).
`;
}

function renderContent(
  source: string,
  doc: DocumentData | null,
): { ok: boolean } {
  try {
    const result = renderMarkdown(source, config);
    const clean = sanitizeHtml(result.html, result.mathMarker);
    content.innerHTML = clean;
    enhanceContent(content, doc?.dir ?? null, config.security.remote_images);
    toc.build();
    diagramRenderer?.destroy();
    diagramRenderer = new DiagramRenderer(
      content,
      result.diagrams,
      diagramUrl,
      () => theme,
    );
    search.refresh(false);
    if (result.diagramLimitHit) {
      statusline.message(
        `Diagram limit reached (${config.security.max_diagrams}); some diagrams show source only`,
      );
    }
    return { ok: true };
  } catch (err) {
    showBanner(
      `Render error: ${err instanceof Error ? err.message : String(err)}`,
      true,
    );
    return { ok: false };
  }
}

async function displayDocument(
  doc: DocumentData,
  options: DisplayOptions,
): Promise<void> {
  currentDoc = doc;
  statusline.setFile(doc.name);
  setWindowTitle(`${doc.name} — Zorgon`);

  const { ok } = renderContent(doc.content, doc);
  if (!ok) return;

  if (options.hash) {
    scrollToHash(options.hash);
  } else if (options.preserve) {
    restoreScroll(options.preserve);
  } else if (typeof options.scrollY === "number") {
    window.scrollTo(0, options.scrollY);
  } else {
    window.scrollTo(0, 0);
    requestAnimationFrame(() => window.scrollTo(0, 0));
  }

  if (options.recordHistory) {
    pushHistory(doc, options.hash ?? "");
  } else if (historyIndex >= 0) {
    history[historyIndex].doc = doc;
  }

  setWatchForCurrent();
  updateStatus();
}

function addWelcomeLogo(): void {
  const logo = document.createElement("img");
  logo.className = "welcome-logo";
  logo.src = "/zorgon.svg";
  logo.alt = "Zorgon";
  content.prepend(logo);
}

async function displayWelcome(options: DisplayOptions): Promise<void> {
  currentDoc = null;
  statusline.setFile("Zorgon");
  setWindowTitle("Zorgon");
  const { ok } = renderContent(welcomeMarkdown(), null);
  if (!ok) return;
  addWelcomeLogo();

  if (typeof options.scrollY === "number") {
    window.scrollTo(0, options.scrollY);
  } else {
    window.scrollTo(0, 0);
    requestAnimationFrame(() => window.scrollTo(0, 0));
  }

  if (options.recordHistory) {
    pushHistory(null, "");
  }
  updateWatch(null);
  updateStatus();
}

async function navigateToDocument(path: string, hash = ""): Promise<void> {
  saveCurrentScroll();
  try {
    const doc = await invoke<DocumentData>("read_document", { path });
    await displayDocument(doc, { recordHistory: true, hash });
  } catch (err) {
    showBanner(
      `Could not open ${path}: ${err instanceof Error ? err.message : String(err)}`,
      true,
    );
  }
}

async function reloadDocument(preserve = true, silent = false): Promise<void> {
  if (!currentDoc?.path) {
    if (!silent) statusline.message("Nothing to reload");
    return;
  }
  const path = currentDoc.path;
  const saved = preserve ? captureScroll() : undefined;
  try {
    const doc = await invoke<DocumentData>("read_document", { path });
    if (currentDoc?.path !== path) return;
    await displayDocument(doc, {
      recordHistory: false,
      preserve: saved,
    });
    if (!silent) statusline.message("Reloaded");
  } catch (err) {
    showBanner(
      `Reload failed: ${err instanceof Error ? err.message : String(err)}`,
      true,
    );
  }
}

function rerenderCurrent(): void {
  if (!currentDoc) return;
  const saved = captureScroll();
  void displayDocument(currentDoc, {
    recordHistory: false,
    preserve: saved,
  });
}

function navigateHistory(delta: 1 | -1): void {
  if (history.length === 0) return;
  saveCurrentScroll();
  const next = historyIndex + delta;
  if (next < 0 || next >= history.length) {
    statusline.message(delta > 0 ? "No later history" : "No earlier history");
    return;
  }
  historyIndex = next;
  const entry = history[next];
  if (entry.doc) {
    void displayDocument(entry.doc, {
      recordHistory: false,
      hash: entry.hash,
      scrollY: entry.scrollY,
    });
  } else {
    void displayWelcome({
      recordHistory: false,
      scrollY: entry.scrollY,
    });
  }
}

function setTheme(name: string, announce = true): void {
  if (name !== "auto" && !themes.some((t) => t.name === name)) {
    statusline.message(`Unknown theme: ${name}`);
    return;
  }
  config.ui.theme = name;
  theme = findTheme(name, themes);
  applyTheme(theme);
  diagramRenderer?.rerender();
  if (announce) statusline.message(`Theme: ${theme.name}`);
}

function setZoom(zoom: number, announce = true): void {
  config.ui.zoom = clamp(zoom, 0.5, 4);
  applyTypography();
  if (announce) {
    statusline.message(`Zoom: ${Math.round(config.ui.zoom * 100)}%`);
  }
}

async function openTarget(target: string): Promise<void> {
  try {
    if (inTauri()) {
      await invoke("open_target", { target });
    } else if (/^https?:/i.test(target)) {
      window.open(target, "_blank", "noopener,noreferrer");
    } else {
      showBanner("Opening local paths is only available in the desktop app", true);
    }
  } catch (err) {
    showBanner(
      `Could not open ${target}: ${err instanceof Error ? err.message : String(err)}`,
      true,
    );
  }
}

function lastLinkInViewport(): HTMLAnchorElement | null {
  const links = [...content.querySelectorAll<HTMLAnchorElement>("a[href]")];
  const middle = window.innerHeight / 2;
  for (const link of links) {
    const rect = link.getBoundingClientRect();
    if (rect.top <= middle && rect.bottom >= middle) return link;
  }
  return null;
}

let hoveredLink: HTMLAnchorElement | null = null;

function linkForGx(): HTMLAnchorElement | null {
  if (hoveredLink?.isConnected) return hoveredLink;
  return lastLinkInViewport();
}

async function openLink(
  link: HTMLAnchorElement,
  shiftClick = false,
): Promise<void> {
  const href = link.getAttribute("href") ?? "";
  if (!href) return;

  if (href.startsWith("#")) {
    const hash = href.slice(1);
    scrollToHash(hash);
    setCurrentHash(hash);
    return;
  }

  const base = currentDoc?.path ?? "";
  try {
    const resolution = await invoke<LinkResolution>("resolve_link", {
      base,
      href,
    });
    switch (resolution.kind) {
      case "anchor":
        scrollToHash(resolution.hash);
        setCurrentHash(resolution.hash);
        break;
      case "document": {
        if (!resolution.path) break;
        if (shiftClick) {
          await invoke("open_new_window", { path: resolution.path });
        } else {
          await navigateToDocument(resolution.path, resolution.hash);
        }
        break;
      }
      case "external":
        await openTarget(resolution.href);
        break;
      case "file":
      case "directory":
        if (resolution.path) await openTarget(resolution.path);
        break;
    }
  } catch (err) {
    showBanner(
      `Link blocked or unavailable: ${err instanceof Error ? err.message : String(err)}`,
      true,
    );
  }
}

async function copyText(text: string, label: string): Promise<void> {
  if (!text) return;
  try {
    if (inTauri()) {
      await writeText(text);
    } else {
      await navigator.clipboard.writeText(text);
    }
    statusline.message(`Copied ${label}`);
  } catch (err) {
    showBanner(
      `Clipboard error: ${err instanceof Error ? err.message : String(err)}`,
      true,
    );
  }
}

function copySelectionOrCode(): void {
  const selection = window.getSelection()?.toString().trim() ?? "";
  if (selection) {
    void copyText(selection, "selection");
    return;
  }
  if (hoveredLink?.isConnected) {
    void copyText(hoveredLink.getAttribute("href") ?? hoveredLink.href, "link");
    return;
  }
  const codes = [...content.querySelectorAll<HTMLElement>("pre code")];
  const middle = window.innerHeight / 2;
  let closest: HTMLElement | null = null;
  let distance = Number.POSITIVE_INFINITY;
  for (const code of codes) {
    const rect = code.getBoundingClientRect();
    const d = Math.abs(rect.top + rect.height / 2 - middle);
    if (d < distance) {
      closest = code;
      distance = d;
    }
  }
  if (closest?.textContent) {
    void copyText(closest.textContent, "code block");
  } else {
    statusline.message("Nothing to copy");
  }
}

function closeSearch(clear = false): void {
  searchBar.hidden = true;
  searchInput.blur();
  if (clear) {
    search.clear();
    searchInput.value = "";
  }
}

function openSearch(initial?: string): void {
  const value = initial ?? search.getQuery();
  searchInput.value = value;
  searchBar.hidden = false;
  searchInput.focus();
  searchInput.select();
  if (value) search.setQuery(value, true);
}

function hideCommandSuggestions(): void {
  suggestionItems = [];
  suggestionIndex = 0;
  suggestionNavigated = false;
  commandSuggestions.hidden = true;
  commandSuggestions.replaceChildren();
  commandInput.setAttribute("aria-expanded", "false");
  commandInput.removeAttribute("aria-activedescendant");
}

function closeCommand(): void {
  commandBar.hidden = true;
  commandInput.blur();
  window.clearTimeout(suggestionTimer);
  suggestionSeq += 1;
  suggestionMode = "";
  hideCommandSuggestions();
}

function openCommand(initial = ""): void {
  commandInput.value = initial;
  commandBar.hidden = false;
  commandInput.focus();
  commandInput.select();
  suggestionIndex = 0;
  suggestionNavigated = false;
  suggestionMode = "";
  void updateCommandSuggestions();
}

function toggleHelp(force?: boolean): void {
  const show = force ?? helpPanel.hidden;
  helpPanel.hidden = !show;
}

function renderCommandSuggestions(): void {
  if (commandBar.hidden || suggestionItems.length === 0) {
    hideCommandSuggestions();
    return;
  }

  const fragment = document.createDocumentFragment();
  suggestionItems.forEach((item, index) => {
    const row = document.createElement("button");
    row.type = "button";
    row.id = `command-suggestion-${index}`;
    row.className = "command-suggestion";
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", String(index === suggestionIndex));
    if (index === suggestionIndex) row.classList.add("selected");

    const kind = document.createElement("span");
    kind.className = "command-suggestion-kind";
    kind.textContent = SUGGESTION_KIND_LABELS[item.kind];

    const label = document.createElement("span");
    label.className = "command-suggestion-label";
    label.textContent = item.label;

    const detail = document.createElement("span");
    detail.className = "command-suggestion-detail";
    detail.textContent = item.detail;

    row.append(kind, label, detail);
    row.addEventListener("mousedown", (event) => event.preventDefault());
    row.addEventListener("click", () => applyCommandSuggestion(index));
    fragment.append(row);
  });

  commandSuggestions.replaceChildren(fragment);
  commandSuggestions.hidden = false;
  commandInput.setAttribute("aria-expanded", "true");
  commandInput.setAttribute(
    "aria-activedescendant",
    `command-suggestion-${suggestionIndex}`,
  );
  commandSuggestions
    .querySelector(".selected")
    ?.scrollIntoView({ block: "nearest" });
}

function setCommandSuggestions(items: CompletionItem[]): void {
  suggestionItems = items;
  suggestionIndex = 0;
  suggestionNavigated = false;
  renderCommandSuggestions();
}

async function updateCommandSuggestions(): Promise<void> {
  if (commandBar.hidden) return;
  window.clearTimeout(suggestionTimer);

  const query = parseCompletionInput(commandInput.value);
  if (query.mode !== suggestionMode) {
    suggestionMode = query.mode;
    setCommandSuggestions([]);
  }

  const seq = ++suggestionSeq;
  const themeNames = themes.map((item) => item.name);
  if (query.mode !== "open") {
    setCommandSuggestions(buildCompletions(query, themeNames));
    return;
  }

  const base = currentDoc?.dir ?? "";
  if (!inTauri()) return;

  let paths: PathEntry[] = [];
  try {
    paths = await invoke<PathEntry[]>("complete_path", {
      base,
      token: query.token,
    });
  } catch (err) {
    console.warn("zorgon: path completion failed", err);
  }
  if (seq !== suggestionSeq || commandBar.hidden) return;
  setCommandSuggestions(buildCompletions(query, themeNames, paths));
}

function refreshCommandSuggestions(): void {
  window.clearTimeout(suggestionTimer);
  suggestionSeq += 1;
  if (parseCompletionInput(commandInput.value).mode === "open") {
    suggestionTimer = window.setTimeout(() => {
      void updateCommandSuggestions();
    }, 60);
  } else {
    void updateCommandSuggestions();
  }
}

function moveCommandSuggestion(delta: number): void {
  if (suggestionItems.length === 0) return;
  suggestionIndex =
    (suggestionIndex + delta + suggestionItems.length) % suggestionItems.length;
  suggestionNavigated = true;
  renderCommandSuggestions();
}

function applyCommandSuggestion(index: number): void {
  const item = suggestionItems[index];
  if (!item) return;
  const { start } = parseCompletionInput(commandInput.value);
  const value = commandInput.value.slice(0, start) + item.value;
  commandInput.value = value;
  commandInput.setSelectionRange(value.length, value.length);
  suggestionNavigated = false;
  void updateCommandSuggestions();
}

function runSearchWord(): void {
  const selection = window.getSelection()?.toString().trim() ?? "";
  if (!selection) {
    statusline.message("Select text first, then press *");
    return;
  }
  if (selection.length > 200) {
    statusline.message("Selection is too long to search");
    return;
  }
  search.setQuery(selection, true);
  openSearch(selection);
}

async function openPathFromCommand(rawPath: string): Promise<void> {
  if (!rawPath) {
    if (!inTauri()) {
      const typed = window.prompt("Path to Markdown file");
      if (typed) await navigateToDocument(typed);
      return;
    }
    try {
      const selected = await openFileDialog({
        multiple: false,
        directory: false,
        title: "Open Markdown file",
      });
      if (typeof selected === "string") {
        await navigateToDocument(selected);
      }
    } catch (err) {
      showBanner(
        `File dialog failed: ${err instanceof Error ? err.message : String(err)}`,
        true,
      );
    }
    return;
  }
  const baseDir = currentDoc?.dir ?? "";
  const path = rawPath.startsWith("/")
    ? rawPath
    : joinPosixPath(baseDir, rawPath);
  await navigateToDocument(path);
}

async function executeCommand(raw: string): Promise<void> {
  const line = raw.trim().replace(/^:/, "");
  if (!line) return;
  const [command, ...rest] = line.split(/\s+/);
  const argument = rest.join(" ").trim();

  switch (command) {
    case "q":
    case "quit":
      closeWindow();
      break;
    case "open":
      await openPathFromCommand(argument);
      break;
    case "reload":
      await reloadDocument(true);
      break;
    case "zoom": {
      if (!argument) {
        statusline.message(`Zoom: ${Math.round(config.ui.zoom * 100)}%`);
        break;
      }
      const value = Number.parseFloat(argument.replace("%", ""));
      if (!Number.isFinite(value)) {
        statusline.message("Usage: :zoom 125");
        break;
      }
      setZoom(value > 4 ? value / 100 : value);
      break;
    }
    case "search":
      if (!argument) {
        openSearch();
      } else {
        search.setQuery(argument, true);
        openSearch(argument);
      }
      break;
    case "toc":
      if (toc.hasHeadings()) toc.toggle();
      else statusline.message("No headings");
      break;
    case "theme":
      if (!argument) statusline.message(`Theme: ${theme.name}`);
      else setTheme(argument);
      break;
    case "set":
      applySetting(argument);
      break;
    case "help":
      toggleHelp(true);
      break;
    case "version":
      statusline.message(`Zorgon ${appVersion}`);
      break;
    default:
      statusline.message(`Unknown command: ${command}`);
  }
}

function parseBoolean(value: string): boolean | null {
  if (["true", "on", "yes", "1"].includes(value.toLowerCase())) return true;
  if (["false", "off", "no", "0"].includes(value.toLowerCase())) return false;
  return null;
}

function applySetting(expression: string): void {
  if (!expression) {
    statusline.message("Usage: :set key=value");
    return;
  }
  const equals = expression.indexOf("=");
  if (equals < 0) {
    statusline.message("Usage: :set key=value");
    return;
  }
  const key = expression.slice(0, equals).trim();
  const rawValue = expression.slice(equals + 1).trim();
  let needsRender = false;

  switch (key) {
    case "theme":
      setTheme(rawValue);
      return;
    case "font_size":
    case "mono_size":
    case "line_height":
    case "max_width": {
      const value = Number.parseFloat(rawValue);
      if (!Number.isFinite(value)) {
        statusline.message(`${key} needs a number`);
        return;
      }
      if (key === "font_size") config.ui.font_size = clamp(value, 8, 48);
      if (key === "mono_size") config.ui.mono_size = clamp(value, 8, 48);
      if (key === "line_height") config.ui.line_height = clamp(value, 1, 3);
      if (key === "max_width") {
        config.ui.max_width = Math.round(clamp(value, 320, 2400));
      }
      break;
    }
    case "zoom": {
      const value = Number.parseFloat(rawValue.replace("%", ""));
      if (!Number.isFinite(value)) {
        statusline.message("zoom needs a number");
        return;
      }
      setZoom(value > 4 ? value / 100 : value, false);
      break;
    }
    case "font_family":
      config.ui.font_family = rawValue;
      break;
    case "mono_font":
      config.ui.mono_font = rawValue;
      break;
    case "statusline": {
      const value = parseBoolean(rawValue);
      if (value === null) {
        statusline.message("statusline expects true or false");
        return;
      }
      config.ui.statusline = value;
      break;
    }
    case "remote_images":
      if (!["ask", "allow", "block"].includes(rawValue)) {
        statusline.message("remote_images must be ask, allow, or block");
        return;
      }
      config.security.remote_images = rawValue as Config["security"]["remote_images"];
      needsRender = true;
      break;
    case "allow_html": {
      const value = parseBoolean(rawValue);
      if (value === null) {
        statusline.message("allow_html expects true or false");
        return;
      }
      config.security.allow_html = value;
      needsRender = true;
      break;
    }
    case "math":
    case "mermaid":
    case "graphviz": {
      const value = parseBoolean(rawValue);
      if (value === null) {
        statusline.message(`${key} expects true or false`);
        return;
      }
      config.markdown[key] = value;
      needsRender = true;
      break;
    }
    case "frontmatter":
      if (!["hide", "table", "code"].includes(rawValue)) {
        statusline.message("frontmatter must be hide, table, or code");
        return;
      }
      config.markdown.frontmatter = rawValue as Config["markdown"]["frontmatter"];
      needsRender = true;
      break;
    case "watch": {
      const value = parseBoolean(rawValue);
      if (value === null) {
        statusline.message("watch expects true or false");
        return;
      }
      config.ui.watch = value;
      setWatchForCurrent();
      break;
    }
    default:
      statusline.message(`Unknown setting: ${key}`);
      return;
  }

  applyTypography();
  if (needsRender) rerenderCurrent();
  statusline.message(`Set ${key}=${rawValue}`);
}

function closeWindow(): void {
  if (inTauri()) {
    void getCurrentWindow()
      .close()
      .catch((err) => showBanner(`Could not close window: ${err}`, true));
  } else {
    window.close();
  }
}

function handleAction(action: string, count: number): void {
  const times = count > 0 ? count : 1;
  const lineHeight =
    Number.parseFloat(getComputedStyle(content).lineHeight) ||
    config.ui.font_size * config.ui.line_height * config.ui.zoom;
  const page = window.innerHeight * 0.9;

  switch (action) {
    case "scroll_down":
      window.scrollBy(0, lineHeight * times);
      break;
    case "scroll_up":
      window.scrollBy(0, -lineHeight * times);
      break;
    case "half_page_down":
      window.scrollBy(0, (window.innerHeight / 2) * times);
      break;
    case "half_page_up":
      window.scrollBy(0, (-window.innerHeight / 2) * times);
      break;
    case "page_down":
      window.scrollBy(0, page * times);
      break;
    case "page_up":
      window.scrollBy(0, -page * times);
      break;
    case "top":
      window.scrollTo(0, 0);
      break;
    case "bottom":
      window.scrollTo(0, document.documentElement.scrollHeight);
      break;
    case "viewport_top":
      window.scrollTo(0, 0);
      break;
    case "viewport_middle":
      window.scrollTo(0, document.documentElement.scrollHeight / 2);
      break;
    case "viewport_bottom":
      window.scrollTo(0, document.documentElement.scrollHeight);
      break;
    case "prev_heading":
    case "next_heading": {
      const direction = action === "next_heading" ? 1 : -1;
      const id = toc.nextHeading(direction);
      if (id) {
        toc.scrollToHeading(id);
        setCurrentHash(id);
      } else {
        window.scrollTo(
          0,
          direction > 0 ? document.documentElement.scrollHeight : 0,
        );
      }
      break;
    }
    case "search":
      openSearch();
      break;
    case "search_next":
      if (!search.next(1)) statusline.message("No search matches");
      break;
    case "search_prev":
      if (!search.next(-1)) statusline.message("No search matches");
      break;
    case "search_word":
      runSearchWord();
      break;
    case "toc":
      if (toc.hasHeadings()) toc.toggle();
      else statusline.message("No headings");
      break;
    case "command":
      openCommand();
      break;
    case "reload":
      void reloadDocument(true);
      break;
    case "quit":
      closeWindow();
      break;
    case "zoom_in":
      setZoom(config.ui.zoom + 0.1 * times);
      break;
    case "zoom_out":
      setZoom(config.ui.zoom - 0.1 * times);
      break;
    case "zoom_reset":
      setZoom(1);
      break;
    case "history_back":
      navigateHistory(-1);
      break;
    case "history_forward":
      navigateHistory(1);
      break;
    case "open_link": {
      const link = linkForGx();
      if (link) {
        void openLink(link);
      } else {
        statusline.message("No link under the mouse");
      }
      break;
    }
    case "copy":
      copySelectionOrCode();
      break;
    case "help":
      toggleHelp();
      break;
    default:
      statusline.message(`Unbound action: ${action}`);
  }
}

let scrollScheduled = false;

function updateStatus(): void {
  toc.updateActive();
  const active = toc.activeId();
  const heading = active
    ? content.querySelector<HTMLElement>(`[id="${CSS.escape(active)}"]`)
    : null;
  statusline.setHeading(heading?.textContent?.trim() ?? null);
  const max = Math.max(
    1,
    document.documentElement.scrollHeight - window.innerHeight,
  );
  statusline.setPosition(window.scrollY / max);
  if (historyIndex >= 0) history[historyIndex].scrollY = window.scrollY;
}

function scheduleStatus(): void {
  if (scrollScheduled) return;
  scrollScheduled = true;
  requestAnimationFrame(() => {
    scrollScheduled = false;
    updateStatus();
  });
}

function handleContentClick(event: MouseEvent): void {
  const target = event.target as HTMLElement;

  const copyButton = target.closest<HTMLButtonElement>(".code-copy");
  if (copyButton) {
    event.preventDefault();
    const pre = copyButton.closest("pre");
    const text = pre?.querySelector("code")?.textContent ?? "";
    void copyText(text, "code block");
    return;
  }

  const remoteButton = target.closest<HTMLButtonElement>(".remote-image-load");
  if (remoteButton) {
    event.preventDefault();
    const source = remoteButton.dataset.src;
    if (!source) return;
    const placeholder = remoteButton.closest<HTMLElement>(".img-placeholder");
    const image = document.createElement("img");
    image.src = source;
    image.alt = placeholder?.querySelector(".img-placeholder-alt")?.textContent ?? "";
    image.loading = "lazy";
    image.decoding = "async";
    image.referrerPolicy = "no-referrer";
    image.className = "remote-image";
    image.addEventListener(
      "error",
      () => {
        const failed = document.createElement("span");
        failed.className = "img-placeholder img-missing";
        failed.textContent = "Remote image failed to load";
        image.replaceWith(failed);
      },
      { once: true },
    );
    placeholder?.replaceWith(image);
    return;
  }

  const anchor = target.closest<HTMLAnchorElement>("a[href]");
  if (anchor) {
    event.preventDefault();
    void openLink(anchor, event.shiftKey);
    return;
  }

  const image = target.closest<HTMLImageElement>("img");
  if (image) {
    event.preventDefault();
    lightbox.open(image.currentSrc || image.src, image.alt);
  }
}

function setupStaticEvents(): void {
  bannerClose.addEventListener("click", hideBanner);
  helpPanel.addEventListener("click", (event) => {
    if (event.target === helpPanel) toggleHelp(false);
  });

  content.addEventListener("click", handleContentClick);
  content.addEventListener("mouseover", (event) => {
    const target = event.target as HTMLElement;
    const link = target.closest<HTMLAnchorElement>("a[href]");
    if (link) hoveredLink = link;
  });

  searchInput.addEventListener("input", () => {
    const value = searchInput.value;
    window.clearTimeout(searchDebounce);
    searchDebounce = window.setTimeout(() => {
      search.setQuery(value, true);
    }, 100);
  });
  searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      closeSearch();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeSearch();
    } else {
      event.stopPropagation();
    }
  });

  commandInput.addEventListener("input", refreshCommandSuggestions);
  commandInput.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!commandSuggestions.hidden && suggestionItems.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        moveCommandSuggestion(event.key === "ArrowDown" ? 1 : -1);
        return;
      }
    }
    if (event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      if (!commandSuggestions.hidden && suggestionItems.length > 0) {
        applyCommandSuggestion(suggestionIndex);
      }
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      if (
        suggestionNavigated &&
        !commandSuggestions.hidden &&
        suggestionItems.length > 0
      ) {
        applyCommandSuggestion(suggestionIndex);
        return;
      }
      const value = commandInput.value;
      closeCommand();
      void executeCommand(value);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeCommand();
    } else {
      event.stopPropagation();
    }
  });

  window.addEventListener("scroll", scheduleStatus, { passive: true });
  window.addEventListener("resize", scheduleStatus);
  window.addEventListener("keydown", (event) => {
    if (lightbox.handleKey(event)) {
      event.preventDefault();
      return;
    }
    if (isEditableTarget(event.target)) return;

    if (event.key === "Escape") {
      keymap?.reset();
      if (!helpPanel.hidden) {
        toggleHelp(false);
      } else if (!tocPanel.hidden) {
        toc.toggle(false);
      } else if (search.getQuery()) {
        closeSearch(true);
      }
      event.preventDefault();
      return;
    }

    if (!helpPanel.hidden) {
      if (event.key === "?") {
        toggleHelp(false);
        event.preventDefault();
      }
      return;
    }

    keymap?.handle(event);
  });

  window
    .matchMedia?.("(prefers-color-scheme: dark)")
    .addEventListener("change", () => {
      if (config.ui.theme === "auto") {
        theme = findTheme("auto", themes);
        applyTheme(theme);
        diagramRenderer?.rerender();
      }
    });
}

async function setupTauriEvents(): Promise<void> {
  if (!inTauri()) return;
  await listen<{ path: string }>("document-changed", (event) => {
    if (!currentDoc?.path || currentDoc.path !== event.payload.path) return;
    window.clearTimeout(reloadTimer);
    reloadTimer = window.setTimeout(() => {
      reloadTimer = 0;
      void reloadDocument(true, true);
    }, 100);
  });
  await listen<DocumentData>("open-document", (event) => {
    saveCurrentScroll();
    void displayDocument(event.payload, { recordHistory: true });
  });
  await listen<string>("app-error", (event) => {
    showBanner(event.payload, true);
  });
}

let reloadTimer = 0;
let searchDebounce = 0;

async function init(): Promise<void> {
  setupStaticEvents();

  let boot: Bootstrap | null = null;
  try {
    boot = await invoke<Bootstrap>("bootstrap");
  } catch (err) {
    if (inTauri()) {
      showBanner(
        `Could not initialize: ${err instanceof Error ? err.message : String(err)}`,
        true,
      );
    }
  }

  if (boot) {
    config = boot.config;
    themes = loadThemes(boot.userThemes);
    configPath = boot.configPath;
    appVersion = boot.version;
    diagramUrl = boot.diagramUrl;
    statusline.setVisible(config.ui.statusline);
  }

  theme = findTheme(config.ui.theme, themes);
  applyTheme(theme);
  applyTypography();
  setWindowTitle("Zorgon");
  keymap = new Keymap(config.keys, handleAction);

  if (boot?.warning) showBanner(boot.warning, false);
  if (boot?.error) showBanner(boot.error, true);

  // WebKitGTK derives page zoom from the GTK font DPI. An unwrapped GTK app
  // on Wayland can miss gsettings-desktop-schemas, making GTK report DPI=-1
  // and WebKit compute a negative zoom. The Nix package/dev shell provide the
  // schema; this guard explains the failure for manual builds.
  if (window.devicePixelRatio < 0 || window.innerWidth < 0) {
    showBanner(
      "WebKitGTK could not determine the display DPI. Install gsettings-desktop-schemas (or use the Nix package) and restart. See README.md.",
      true,
    );
  }

  if (boot?.document) {
    await displayDocument(boot.document, { recordHistory: true });
  } else {
    await displayWelcome({ recordHistory: true });
  }

  void setupTauriEvents().catch((err) => {
    console.warn("zorgon: event setup failed", err);
  });
}

void init();
