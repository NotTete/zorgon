export type KeyHandler = (
  action: string,
  count: number,
  event: KeyboardEvent,
) => void;

export const DEFAULT_KEYS: Record<string, string[]> = {
  scroll_down: ["j", "<Down>"],
  scroll_up: ["k", "<Up>"],
  half_page_down: ["Ctrl+d"],
  half_page_up: ["Ctrl+u"],
  page_down: ["Ctrl+f", "<PageDown>", "<Space>"],
  page_up: ["Ctrl+b", "<PageUp>"],
  top: ["gg"],
  bottom: ["G"],
  viewport_top: ["H"],
  viewport_middle: ["M"],
  viewport_bottom: ["L"],
  prev_heading: ["{"],
  next_heading: ["}"],
  search: ["/"],
  search_next: ["n"],
  search_prev: ["N"],
  search_word: ["*"],
  toc: ["<Tab>"],
  command: [":"],
  reload: ["r"],
  quit: ["q"],
  zoom_in: ["+", "="],
  zoom_out: ["-"],
  zoom_reset: ["0"],
  history_back: ["Ctrl+j", "Ctrl+o", "Alt+<Left>"],
  history_forward: ["Ctrl+k", "Ctrl+i", "Alt+<Right>"],
  open_link: ["gx"],
  copy: ["yy"],
  help: ["?"],
};

function normalizeSequence(sequence: string): string {
  const trimmed = sequence.trim();
  if (!trimmed) return trimmed;
  return trimmed
    .replace(/^Alt\+Left$/, "Alt+<Left>")
    .replace(/^Alt\+Right$/, "Alt+<Right>")
    .replace(/^Ctrl\+([a-zA-Z])$/, (_m, key: string) => `Ctrl+${key.toLowerCase()}`);
}

function normalizeEvent(event: KeyboardEvent): string | null {
  if (event.metaKey) return null;
  const special: Record<string, string> = {
    ArrowDown: "<Down>",
    ArrowUp: "<Up>",
    ArrowLeft: "<Left>",
    ArrowRight: "<Right>",
    PageDown: "<PageDown>",
    PageUp: "<PageUp>",
    Home: "<Home>",
    End: "<End>",
    Escape: "<Esc>",
    Tab: "<Tab>",
    ISO_Left_Tab: "<Tab>",
    Enter: "<Enter>",
    Backspace: "<Backspace>",
    Delete: "<Delete>",
    " ": "<Space>",
  };
  let key = special[event.key] ?? event.key;
  if (key.length === 1 && (event.ctrlKey || event.altKey)) {
    key = key.toLowerCase();
  }
  if (key === "Control" || key === "Alt" || key === "Shift" || key === "Meta") {
    return null;
  }
  let prefix = "";
  if (event.ctrlKey) prefix += "Ctrl+";
  if (event.altKey) prefix += "Alt+";
  return `${prefix}${key}`;
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

export class Keymap {
  private sequences = new Map<string, string>();
  private pending = "";
  private count = "";
  private timer: number | null = null;
  private handler: KeyHandler;

  constructor(config: Record<string, string[]>, handler: KeyHandler) {
    this.handler = handler;
    for (const [action, sequences] of Object.entries(DEFAULT_KEYS)) {
      const configured = config[action];
      for (const sequence of configured?.length ? configured : sequences) {
        const normalized = normalizeSequence(sequence);
        if (normalized) this.sequences.set(normalized, action);
      }
    }
    for (const [action, sequences] of Object.entries(config)) {
      if (DEFAULT_KEYS[action]) continue;
      for (const sequence of sequences) {
        const normalized = normalizeSequence(sequence);
        if (normalized) this.sequences.set(normalized, action);
      }
    }
  }

  reset(): void {
    this.pending = "";
    this.count = "";
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  handle(event: KeyboardEvent): boolean {
    if (isEditableTarget(event.target)) return false;
    const token = normalizeEvent(event);
    if (!token) return false;

    if (!this.pending && !event.ctrlKey && !event.altKey && /^[0-9]$/.test(token)) {
      if (token === "0" && this.count === "") {
        // 0 alone is zoom reset, handled as a normal binding below.
      } else {
        this.count += token;
        event.preventDefault();
        return true;
      }
    }

    const candidate = this.pending + token;
    if (this.sequences.has(candidate)) {
      const action = this.sequences.get(candidate) ?? "";
      const count = this.count ? Number.parseInt(this.count, 10) : 0;
      this.reset();
      event.preventDefault();
      this.handler(action, count, event);
      return true;
    }

    if ([...this.sequences.keys()].some((sequence) => sequence.startsWith(candidate))) {
      this.pending = candidate;
      event.preventDefault();
      if (this.timer !== null) window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.reset(), 800);
      return true;
    }

    this.reset();
    return false;
  }
}
