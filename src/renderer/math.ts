import katex from "katex";
import "katex/dist/katex.min.css";
import type MarkdownIt from "markdown-it";

const MAX_TEX_BYTES = 20_000;
const MAX_EXPAND = 1000;
const MAX_SIZE = 100;

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function renderKatex(tex: string, displayMode: boolean): string {
  if (!tex.trim()) return "";
  if (tex.length > MAX_TEX_BYTES) {
    return `<code class="math-error">Math expression is too large</code>`;
  }
  try {
    return katex.renderToString(tex, {
      displayMode,
      throwOnError: false,
      trust: false,
      strict: "ignore",
      maxExpand: MAX_EXPAND,
      maxSize: MAX_SIZE,
      output: "htmlAndMathml",
    });
  } catch (err) {
    return `<code class="math-error">${escapeHtml(String(err))}</code>`;
  }
}

interface MarkdownToken {
  content: string;
  markup: string;
  block?: boolean;
  type: string;
}

interface BlockState {
  src: string;
  bMarks: number[];
  eMarks: number[];
  tShift: number[];
  line: number;
  lineMax: number;
  push(type: string, tag: string, nesting: number): MarkdownToken;
}

interface InlineState {
  src: string;
  pos: number;
  posMax: number;
  pending: string;
  push(type: string, tag: string, nesting: number): MarkdownToken;
}

function lineOf(src: string, index: number): number {
  let line = 0;
  for (let i = 0; i < index; i += 1) {
    if (src.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function mathBlock(state: BlockState, startLine: number, endLine: number, silent: boolean): boolean {
  const start = state.bMarks[startLine] + state.tShift[startLine];
  const firstLineEnd = state.eMarks[startLine];
  if (start + 1 >= firstLineEnd) return false;
  if (state.src.slice(start, start + 2) !== "$$") return false;

  const contentStart = start + 2;
  const close = state.src.indexOf("$$", contentStart);
  if (close < 0) return false;
  const closeLine = lineOf(state.src, close);
  if (closeLine >= endLine) return false;
  const after = state.src.slice(close + 2, state.eMarks[closeLine]);
  if (after.trim() !== "") return false;
  if (silent) return true;

  const content = state.src.slice(contentStart, close);
  const token = state.push("math_block", "math", 0);
  token.block = true;
  token.content = content.trim();
  token.markup = "$$";
  state.line = closeLine + 1;
  return true;
}

function findClosingDollar(src: string, from: number, lineEnd: number): number {
  let index = from;
  while (index < lineEnd) {
    const next = src.indexOf("$", index);
    if (next < 0 || next >= lineEnd) return -1;
    if (src.charCodeAt(next - 1) === 92) {
      index = next + 1;
      continue;
    }
    if (next === from) {
      index = next + 1;
      continue;
    }
    if (src.charCodeAt(next + 1) === 36) {
      index = next + 2;
      continue;
    }
    return next;
  }
  return -1;
}

function mathInline(state: InlineState, silent: boolean): boolean {
  const start = state.pos;
  if (state.src.charCodeAt(start) !== 36) return false;
  const isDouble = state.src.charCodeAt(start + 1) === 36;
  const marker = isDouble ? "$$" : "$";
  const contentStart = start + marker.length;
  const lineEnd = state.src.indexOf("\n", contentStart);
  const end = lineEnd < 0 ? state.posMax : Math.min(lineEnd, state.posMax);

  const first = state.src.charCodeAt(contentStart);
  if (
    Number.isNaN(first) ||
    first === 32 ||
    first === 9 ||
    first === 10 ||
    first === 36
  ) {
    return false;
  }

  let close = -1;
  if (isDouble) {
    close = state.src.indexOf("$$", contentStart);
    if (close < 0 || close + 2 > state.posMax) return false;
  } else {
    close = findClosingDollar(state.src, contentStart, end);
    if (close < 0) return false;
    const before = state.src.charCodeAt(close - 1);
    const after = state.src.charCodeAt(close + 1);
    if (before === 32 || before === 9) return false;
    if (after >= 48 && after <= 57) return false;
    if (state.src.charCodeAt(close + 1) === 36) return false;
  }

  const content = state.src.slice(contentStart, close);
  if (!content.trim() || content.length > MAX_TEX_BYTES) return false;
  if (silent) return true;

  const token = state.push(isDouble ? "math_inline_display" : "math_inline", "math", 0);
  token.content = content;
  token.markup = marker;
  state.pos = close + marker.length;
  return true;
}

export function mathPlugin(md: MarkdownIt): void {
  md.block.ruler.before("fence", "math_block", mathBlock as never, {
    alt: ["paragraph", "reference", "blockquote", "list"],
  });
  md.inline.ruler.before("escape", "math_inline", mathInline as never);
  md.renderer.rules.math_block = (tokens, idx, _options, env) =>
    `<div class="math-block" data-mv-math="${env.mathMarker}">${renderKatex(tokens[idx].content, true)}</div>\n`;
  md.renderer.rules.math_inline = (tokens, idx, _options, env) =>
    `<span class="math-inline" data-mv-math="${env.mathMarker}">${renderKatex(tokens[idx].content, false)}</span>`;
  md.renderer.rules.math_inline_display = (tokens, idx, _options, env) =>
    `<span class="math-inline math-inline-display" data-mv-math="${env.mathMarker}">${renderKatex(tokens[idx].content, true)}</span>`;
}
