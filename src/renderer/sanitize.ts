import DOMPurify from "dompurify";
import type { Theme } from "../types";

const FORBIDDEN_TAGS = [
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "base",
  "meta",
  "link",
  "form",
  "textarea",
  "select",
  "option",
  "button",
  "template",
  "noscript",
];

const FORBIDDEN_ATTRS = [
  "srcset",
  "ping",
  "action",
  "formaction",
  "autofocus",
  "contenteditable",
  "srcdoc",
];

/**
 * Sanitize rendered Markdown. Style attributes are stripped from everything
 * except KaTeX output, which is tagged with a random marker for this render.
 */
export function sanitizeHtml(html: string, mathMarker: string): string {
  const hook = (node: Element, data: { attrName: string; keepAttr: boolean }) => {
    if (data.attrName !== "style") return;
    const marked = node.closest?.(`[data-mv-math="${mathMarker}"]`);
    if (!marked) data.keepAttr = false;
  };
  DOMPurify.addHook("uponSanitizeAttribute", hook);
  try {
    return DOMPurify.sanitize(html, {
      USE_PROFILES: { html: true, svg: true, svgFilters: true, mathMl: true },
      FORBID_TAGS: FORBIDDEN_TAGS,
      FORBID_ATTR: FORBIDDEN_ATTRS,
      ALLOW_DATA_ATTR: true,
      ALLOW_UNKNOWN_PROTOCOLS: false,
      KEEP_CONTENT: true,
      SANITIZE_DOM: true,
      ADD_ATTR: ["data-mv-math"],
    });
  } finally {
    DOMPurify.removeHook("uponSanitizeAttribute");
  }
}

/** Sanitize a Graphviz SVG with an SVG-specific allowlist and post-pass. */
export function sanitizeSvg(svg: string): string {
  const clean = DOMPurify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: [
      "script",
      "style",
      "foreignObject",
      "a",
      "image",
      "iframe",
      "object",
      "embed",
      "audio",
      "video",
      "canvas",
    ],
    FORBID_ATTR: ["style"],
    KEEP_CONTENT: true,
    SANITIZE_DOM: true,
  });
  if (!clean) return "";

  const parsed = new DOMParser().parseFromString(clean, "image/svg+xml");
  if (parsed.querySelector("parsererror")) return "";
  const root = parsed.documentElement;
  if (!root || root.tagName.toLowerCase() !== "svg") return "";

  for (const el of [...root.querySelectorAll("*")]) {
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      const value = attr.value.trim();
      if (name.startsWith("on")) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === "style") {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === "href" || name === "xlink:href") {
        if (!value.startsWith("#")) el.removeAttribute(attr.name);
        continue;
      }
      if (/url\s*\(\s*['"]?(?!#)/i.test(value)) {
        el.removeAttribute(attr.name);
      }
    }
  }
  return root.outerHTML;
}

/**
 * Mermaid relies on a generated <style> block for its palette. Sanitization
 * removes all document-provided CSS, so we replace it with a scoped stylesheet
 * generated only from the trusted Base16 theme colors.
 */
export function styleMermaidSvg(svg: string, theme: Theme, rootId: string): string {
  const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
  if (parsed.querySelector("parsererror")) return svg;
  const root = parsed.documentElement;
  if (!root || root.tagName.toLowerCase() !== "svg") return svg;
  root.id = rootId;

  // Mermaid puts its intrinsic size in a root `style="max-width: ..."`. The
  // sanitizer removes all style attributes, so restore the same constraint as
  // width/height attributes. Otherwise `width="100%"` makes a tall diagram
  // scale up to the full column width and its text becomes enormous.
  const viewBox = (root.getAttribute("viewBox") ?? "")
    .trim()
    .split(/[\s,]+/)
    .map((part) => Number.parseFloat(part));
  if (
    viewBox.length === 4 &&
    Number.isFinite(viewBox[2]) &&
    viewBox[2] > 0 &&
    Number.isFinite(viewBox[3]) &&
    viewBox[3] > 0
  ) {
    root.setAttribute("width", String(viewBox[2]));
    root.setAttribute("height", String(viewBox[3]));
  }

  const css = `
#${rootId} { font-family: sans-serif; font-size: 16px; }
#${rootId} text { fill: ${theme.base05} !important; }
#${rootId} .label,
#${rootId} .nodeLabel,
#${rootId} .edgeLabel,
#${rootId} .cluster-label,
#${rootId} .titleText,
#${rootId} .sectionTitle,
#${rootId} .taskText,
#${rootId} .taskTextOutsideRight,
#${rootId} .taskTextOutsideLeft { fill: ${theme.base05} !important; color: ${theme.base05} !important; }
#${rootId} .node rect,
#${rootId} .node circle,
#${rootId} .node ellipse,
#${rootId} .node polygon,
#${rootId} .node path,
#${rootId} .stateGroup rect,
#${rootId} .stateGroup circle,
#${rootId} .classGroup rect,
#${rootId} .entityBox,
#${rootId} .actor,
#${rootId} .task,
#${rootId} .labelBox { fill: ${theme.base01} !important; stroke: ${theme.base0D} !important; }
#${rootId} .node .label,
#${rootId} .nodeLabel { color: ${theme.base05} !important; }
#${rootId} .edgePath .path,
#${rootId} .flowchart-link,
#${rootId} .relation,
#${rootId} .relationshipLine,
#${rootId} .transition,
#${rootId} .messageLine0,
#${rootId} .messageLine1 { stroke: ${theme.base03} !important; fill: none !important; }
#${rootId} .arrowheadPath,
#${rootId} .marker { fill: ${theme.base03} !important; stroke: ${theme.base03} !important; }
#${rootId} .edgeLabel,
#${rootId} .edgeLabel rect,
#${rootId} .labelBkg { background-color: ${theme.base00} !important; fill: ${theme.base00} !important; }
#${rootId} .cluster rect { fill: ${theme.base00} !important; stroke: ${theme.base02} !important; }
#${rootId} .cluster text,
#${rootId} .cluster .label { fill: ${theme.base05} !important; }
#${rootId} .note rect { fill: ${theme.base01} !important; stroke: ${theme.base02} !important; }
#${rootId} .noteText,
#${rootId} .note text { fill: ${theme.base05} !important; }
#${rootId} .activation0,
#${rootId} .activation1,
#${rootId} .activation2 { fill: ${theme.base02} !important; stroke: ${theme.base0D} !important; }
#${rootId} .section { fill: ${theme.base01} !important; opacity: 0.6; }
#${rootId} .grid .tick line { stroke: ${theme.base02} !important; }
#${rootId} .grid .tick text { fill: ${theme.base05} !important; }
#${rootId} .pieCircle { stroke: ${theme.base00} !important; }
#${rootId} .legend rect { fill: ${theme.base01} !important; stroke: ${theme.base02} !important; }
#${rootId} .legend text { fill: ${theme.base05} !important; }
#${rootId} .er.entityBox { fill: ${theme.base01} !important; stroke: ${theme.base0D} !important; }
#${rootId} .er.attributeBoxOdd,
#${rootId} .er.attributeBoxEven { fill: ${theme.base00} !important; stroke: ${theme.base02} !important; }
#${rootId} .mindmap-node rect,
#${rootId} .mindmap-node circle { fill: ${theme.base01} !important; stroke: ${theme.base0D} !important; }
`;

  const style = parsed.createElementNS("http://www.w3.org/2000/svg", "style");
  style.textContent = css;
  root.insertBefore(style, root.firstChild);
  return root.outerHTML;
}

