import { describe, expect, it } from "vitest";
import { renderMarkdown } from "../src/renderer/markdown";
import { sanitizeHtml, sanitizeSvg, styleMermaidSvg } from "../src/renderer/sanitize";
import { defaultConfig } from "../src/defaults";
import { builtinThemes } from "../src/themes";

describe("HTML sanitizer", () => {
  it("removes scripts, event handlers and javascript: links", async () => {
    const html =
      '<p>ok</p><script>alert(1)</script><img src="x" onerror="alert(2)"><a href="javascript:alert(3)">bad</a>';
    const clean = sanitizeHtml(html, "marker");
    expect(clean).not.toContain("<script");
    expect(clean).not.toContain("onerror");
    expect(clean).not.toContain("javascript:");
    expect(clean).toContain("<p>ok</p>");
  });

  it("strips document CSS but keeps KaTeX layout styles", async () => {
    const spoof = sanitizeHtml(
      '<span class="katex" style="background:url(https://tracker/x)">x</span>',
      "marker",
    );
    expect(spoof).not.toContain("style=");

    const result = await renderMarkdown("$$x^2$$", structuredClone(defaultConfig));
    const math = sanitizeHtml(result.html, result.mathMarker);
    expect(math).toContain("katex");
    expect(math).toContain("style=");
    expect(math).toContain(`data-mv-math="${result.mathMarker}"`);
  });

  it("blocks embedded frames and forms", async () => {
    const clean = sanitizeHtml(
      '<iframe src="https://x"></iframe><form action="https://x"><input></form><object data="x"></object>',
      "marker",
    );
    expect(clean).not.toContain("<iframe");
    expect(clean).not.toContain("<form");
    expect(clean).not.toContain("<object");
  });
});

describe("SVG sanitizer", () => {
  it("removes scripts, events, external references and foreignObject", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">
      <script>alert(2)</script>
      <foreignObject><div>x</div></foreignObject>
      <a href="https://evil.example"><text>click</text></a>
      <image href="file:///etc/passwd"/>
      <rect width="10" height="10" fill="url(https://evil/x)" style="fill:red"/>
      <text>safe</text>
    </svg>`;
    const clean = sanitizeSvg(svg);
    expect(clean).toContain("<svg");
    expect(clean).toContain("safe");
    expect(clean).not.toContain("<script");
    expect(clean).not.toContain("onload");
    expect(clean).not.toContain("foreignObject");
    expect(clean).not.toContain("https://evil");
    expect(clean).not.toContain("file://");
    expect(clean).not.toContain("style=");
  });

  it("rejects non-SVG input", async () => {
    expect(sanitizeSvg("<html><body>x</body></html>")).toBe("");
  });

  it("adds a scoped, theme-derived stylesheet for Mermaid output", async () => {
    const theme = builtinThemes.find((t) => t.name === "base16-gruvbox-dark-hard")!;
    const svg = sanitizeSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 120 360"><g class="node"><rect width="10" height="10"/><text>A</text></g></svg>',
    );
    const styled = styleMermaidSvg(svg, theme, "zorgon-mermaid-1");
    expect(styled).toContain('id="zorgon-mermaid-1"');
    expect(styled).toContain("<style>");
    expect(styled).toContain(theme.base05);
    expect(styled).toContain(theme.base0D);
    expect(styled).toContain("#zorgon-mermaid-1 .node rect");
    // Sanitization removes Mermaid's inline max-width style; the intrinsic
    // viewBox dimensions must be restored so tall diagrams do not scale up.
    expect(styled).toContain('width="120"');
    expect(styled).toContain('height="360"');
  });
});
