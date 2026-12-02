import MarkdownIt from "markdown-it";
import anchor from "markdown-it-anchor";
import deflist from "markdown-it-deflist";
import { full as emoji } from "markdown-it-emoji";
import footnote from "markdown-it-footnote";
import taskLists from "markdown-it-task-lists";
import hljs from "highlight.js/lib/common";
import { load as loadYaml } from "js-yaml";

import type {
  Config,
  DiagramKind,
  DiagramSpec,
  FrontmatterMode,
  RenderResult,
} from "../types";
import { escapeHtml, randomMarker } from "../util";
import { mathPlugin } from "./math";

interface RenderEnv {
  diagrams: DiagramSpec[];
  diagramSeq: number;
  diagramLimitHit: boolean;
  mathMarker: string;
  config: Config;
}

const MAX_FRONTMATTER_BYTES = 64 * 1024;
const MAX_FALLBACK_SOURCE = 20_000;

function slugify(text: string): string {
  const slug = text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
  return slug || "section";
}

function splitFrontmatter(source: string): { body: string; raw: string | null } {
  if (!source.startsWith("---")) return { body: source, raw: null };
  const firstNewline = source.indexOf("\n");
  if (firstNewline < 0) return { body: source, raw: null };
  if (source.slice(0, firstNewline).trimEnd() !== "---") {
    return { body: source, raw: null };
  }

  let index = firstNewline + 1;
  while (index <= source.length) {
    const newline = source.indexOf("\n", index);
    const lineEnd = newline < 0 ? source.length : newline;
    const line = source.slice(index, lineEnd).trim();
    if (line === "---" || line === "...") {
      return {
        body: source.slice(newline < 0 ? source.length : newline + 1),
        raw: source.slice(firstNewline + 1, index),
      };
    }
    if (newline < 0) break;
    index = newline + 1;
  }
  return { body: source, raw: null };
}

function formatFrontmatterValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function renderFrontmatter(raw: string, mode: FrontmatterMode): string {
  if (mode === "hide") return "";
  const code = `<pre class="frontmatter-source"><code>${escapeHtml(raw)}</code></pre>`;
  if (mode === "code") return code;
  if (raw.length > MAX_FRONTMATTER_BYTES) {
    return `<div class="frontmatter-error">Frontmatter is too large to display as a table.</div>${code}`;
  }
  try {
    const parsed = loadYaml(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return code;
    }
    const rows = Object.entries(parsed as Record<string, unknown>)
      .map(
        ([key, value]) =>
          `<tr><th>${escapeHtml(key)}</th><td>${escapeHtml(
            formatFrontmatterValue(value),
          )}</td></tr>`,
      )
      .join("");
    return `<table class="frontmatter-table"><tbody>${rows}</tbody></table>`;
  } catch (err) {
    return `<div class="frontmatter-error">Invalid frontmatter: ${escapeHtml(
      String(err),
    )}</div>${code}`;
  }
}

function highlightCode(code: string, language: string): string {
  const lang = language.toLowerCase();
  if (lang && hljs.getLanguage(lang)) {
    try {
      const highlighted = hljs.highlight(code, {
        language: lang,
        ignoreIllegals: true,
      }).value;
      return `<pre class="hljs"><code class="hljs language-${escapeHtml(
        lang,
      )}">${highlighted}</code></pre>`;
    } catch {
      // fall through to escaped code
    }
  }
  return `<pre class="hljs"><code class="hljs">${escapeHtml(code)}</code></pre>`;
}

function diagramPlaceholder(spec: DiagramSpec): string {
  const source =
    spec.source.length > MAX_FALLBACK_SOURCE
      ? `${spec.source.slice(0, MAX_FALLBACK_SOURCE)}\n…`
      : spec.source;
  return `<div class="diagram" data-diagram-id="${spec.id}" data-kind="${
    spec.kind
  }"><div class="diagram-loading">Rendering ${spec.kind}…</div><details class="diagram-source"><summary>${
    spec.kind
  } source</summary><pre><code class="language-${
    spec.kind
  }">${escapeHtml(source)}</code></pre></details></div>`;
}

function diagramKind(info: string): DiagramKind | null {
  const language = info.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  if (language === "mermaid") return "mermaid";
  if (language === "dot" || language === "graphviz") return "graphviz";
  return null;
}

function createMarkdown(config: Config): MarkdownIt {
  const md = new MarkdownIt({
    html: config.security.allow_html,
    linkify: true,
    typographer: false,
    breaks: false,
    highlight: highlightCode,
  });

  md.use(footnote);
  md.use(taskLists, { enabled: false, label: false, labelAfter: false });
  md.use(deflist);
  md.use(emoji);
  md.use(anchor, {
    slugify,
    uniqueSlugStartIndex: 2,
    tabIndex: false,
    permalink: false,
  });
  if (config.markdown.math) md.use(mathPlugin);

  const defaultFence = md.renderer.rules.fence;
  md.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const kind = diagramKind(token.info);
    const renderEnv = env as RenderEnv;

    if (!kind) {
      return defaultFence
        ? defaultFence(tokens, idx, options, env, self)
        : self.renderToken(tokens, idx, options);
    }

    const enabled =
      kind === "mermaid"
        ? renderEnv.config.markdown.mermaid
        : renderEnv.config.markdown.graphviz;
    if (!enabled) {
      return defaultFence
        ? defaultFence(tokens, idx, options, env, self)
        : self.renderToken(tokens, idx, options);
    }

    if (token.content.length > renderEnv.config.security.max_diagram_bytes) {
      return `<div class="diagram-error">${kind} source exceeds the ${renderEnv.config.security.max_diagram_bytes} byte limit.</div>${
        defaultFence
          ? defaultFence(tokens, idx, options, env, self)
          : self.renderToken(tokens, idx, options)
      }`;
    }

    if (renderEnv.diagrams.length >= renderEnv.config.security.max_diagrams) {
      renderEnv.diagramLimitHit = true;
      return `<div class="diagram-error">Diagram limit reached (${renderEnv.config.security.max_diagrams}). Showing source instead.</div>${
        defaultFence
          ? defaultFence(tokens, idx, options, env, self)
          : self.renderToken(tokens, idx, options)
      }`;
    }

    const spec: DiagramSpec = {
      id: renderEnv.diagramSeq,
      kind,
      source: token.content,
    };
    renderEnv.diagramSeq += 1;
    renderEnv.diagrams.push(spec);
    return diagramPlaceholder(spec);
  };

  return md;
}

let cachedMarkdown: { key: string; md: MarkdownIt } | null = null;

function markdownFor(config: Config): MarkdownIt {
  const key = `${config.security.allow_html ? 1 : 0}:${
    config.markdown.math ? 1 : 0
  }`;
  if (cachedMarkdown?.key === key) return cachedMarkdown.md;
  const md = createMarkdown(config);
  cachedMarkdown = { key, md };
  return md;
}

export function renderMarkdown(source: string, config: Config): RenderResult {
  const { body, raw } = splitFrontmatter(source);
  const frontmatter =
    raw === null ? "" : renderFrontmatter(raw, config.markdown.frontmatter);
  const md = markdownFor(config);
  const env: RenderEnv = {
    diagrams: [],
    diagramSeq: 0,
    diagramLimitHit: false,
    mathMarker: randomMarker(),
    config,
  };
  const html = frontmatter + md.render(body, env);
  return {
    html,
    diagrams: env.diagrams,
    diagramLimitHit: env.diagramLimitHit,
    mathMarker: env.mathMarker,
  };
}

export { highlightCode, slugify };
