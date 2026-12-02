import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("CSP-sensitive HTML", () => {
  it("keeps inline style blocks out of index.html", () => {
    const html = readFileSync(resolve(process.cwd(), "index.html"), "utf8");
    // Tauri adds a style nonce for inline <style> blocks. Once a nonce is
    // present, 'unsafe-inline' is ignored, which breaks KaTeX's positioning
    // styles and Mermaid's generated SVG stylesheet. Keep critical CSS in an
    // external file instead.
    expect(html).not.toMatch(/<style[\s>]/i);
    expect(html).toContain('href="/src/styles/critical.css"');
  });
});
