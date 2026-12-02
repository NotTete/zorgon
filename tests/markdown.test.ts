import { describe, expect, it } from "vitest";
import { defaultConfig } from "../src/defaults";
import { enhanceAlerts, enhanceTaskLists } from "../src/renderer/enhance";
import { renderMarkdown } from "../src/renderer/markdown";
import { sanitizeHtml } from "../src/renderer/sanitize";
import type { Config } from "../src/types";

function config(): Config {
  return structuredClone(defaultConfig);
}

describe("markdown pipeline", () => {
  it("renders GFM tables, task lists, strikethrough and footnotes", async () => {
    const source = [
      "| a | b |",
      "|---|---|",
      "| 1 | 2 |",
      "",
      "- [x] done",
      "- [ ] todo",
      "",
      "~~gone~~ and a footnote[^1]",
      "",
      "[^1]: note",
    ].join("\n");
    const result = await renderMarkdown(source, config());
    expect(result.html).toContain("<table>");
    expect(result.html).toContain("task-list-item");
    expect(result.html).toContain("<s>gone</s>");
    expect(result.html).toContain("footnote-ref");
  });

  it("creates stable unique heading anchors", async () => {
    const result = await renderMarkdown("# Same\n\n# Same\n\n## Héllo, world!", config());
    expect(result.html).toContain('id="same"');
    expect(result.html).toContain('id="same-2"');
    expect(result.html).toContain('id="hello-world"');
  });

  it("renders inline and block math with KaTeX and a marker", async () => {
    const result = await renderMarkdown("Inline $x^2$ and block:\n\n$$\n\\int_0^1 x dx\n$$\n", config());
    expect(result.html).toContain("katex");
    expect(result.html).toContain(`data-mv-math="${result.mathMarker}"`);
    expect(result.mathMarker).toMatch(/^[0-9a-f]{32}$/);
  });

  it("extracts mermaid and graphviz diagrams", async () => {
    const source = [
      "```mermaid",
      "flowchart TD",
      "  A --> B",
      "```",
      "",
      "```dot",
      "digraph { a -> b }",
      "```",
    ].join("\n");
    const result = await renderMarkdown(source, config());
    expect(result.diagrams).toHaveLength(2);
    expect(result.diagrams[0].kind).toBe("mermaid");
    expect(result.diagrams[1].kind).toBe("graphviz");
    expect(result.html).toContain('data-kind="mermaid"');
    expect(result.html).toContain('data-kind="graphviz"');
  });

  it("enforces the diagram limit", async () => {
    const cfg = config();
    cfg.security.max_diagrams = 1;
    const result = await renderMarkdown(
      "```mermaid\nflowchart TD\n A-->B\n```\n\n```mermaid\nflowchart LR\n C-->D\n```",
      cfg,
    );
    expect(result.diagrams).toHaveLength(1);
    expect(result.diagramLimitHit).toBe(true);
    expect(result.html).toContain("Diagram limit reached");
  });

  it("removes frontmatter or displays it as a table/code", async () => {
    const source = "---\ntitle: Hello\ntags:\n  - a\n---\n\n# Body";
    const hide = await renderMarkdown(source, config());
    expect(hide.html).not.toContain("title: Hello");
    expect(hide.html).toContain("<h1");

    const cfg = config();
    cfg.markdown.frontmatter = "table";
    const table = await renderMarkdown(source, cfg);
    expect(table.html).toContain("frontmatter-table");
    expect(table.html).toContain("Hello");

    cfg.markdown.frontmatter = "code";
    const code = await renderMarkdown(source, cfg);
    expect(code.html).toContain("frontmatter-source");
  });

  it("renders GitHub alerts as styled blockquotes after enhancement", async () => {
    const result = await renderMarkdown("> [!WARNING]\n> Be careful", config());
    const host = document.createElement("div");
    host.innerHTML = sanitizeHtml(result.html, result.mathMarker);
    enhanceAlerts(host);
    const alert = host.querySelector("blockquote");
    expect(alert?.classList.contains("alert-warning")).toBe(true);
    expect(alert?.querySelector(".alert-title")?.textContent).toBe("Warning");
  });

  it("escapes raw document HTML when raw HTML is disabled", async () => {
    const result = await renderMarkdown(
      '<script>alert(1)</script>\n\n<div onclick="x()">text</div>',
      config(),
    );
    expect(result.html).not.toContain("<script>");
    expect(result.html).not.toContain("<div");
    expect(result.html).toContain("&lt;script&gt;");
  });

  it("renders Markdown images but not raw HTML images by default", async () => {
    const markdown = await renderMarkdown(
      "![Zorgon logo](packaging/zorgon.svg)",
      config(),
    );
    const host = document.createElement("div");
    host.innerHTML = sanitizeHtml(markdown.html, markdown.mathMarker);
    expect(host.querySelector("img")?.getAttribute("src")).toBe(
      "packaging/zorgon.svg",
    );

    const html = await renderMarkdown(
      '<p align="center"><img src="packaging/zorgon.svg"></p>',
      config(),
    );
    expect(html.html).not.toContain("<img");
  });

  it("disables task list checkboxes", async () => {
    const result = await renderMarkdown("- [x] done", config());
    const host = document.createElement("div");
    host.innerHTML = sanitizeHtml(result.html, result.mathMarker);
    enhanceTaskLists(host);
    expect(host.querySelector<HTMLInputElement>("input")?.disabled).toBe(true);
  });

  it("does not render diagrams when disabled", async () => {
    const cfg = config();
    cfg.markdown.mermaid = false;
    const result = await renderMarkdown("```mermaid\nflowchart TD\n A-->B\n```", cfg);
    expect(result.diagrams).toHaveLength(0);
    expect(result.html).toContain("<pre");
  });
});
