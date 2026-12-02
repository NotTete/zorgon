import { classifyImage, isSafeLinkHref, localImageUrl } from "../links";
import type { RemoteImagesPolicy } from "../types";
import type { HLJSApi } from "highlight.js";

const ALERT_TYPES: Record<string, { className: string; label: string }> = {
  NOTE: { className: "note", label: "Note" },
  TIP: { className: "tip", label: "Tip" },
  IMPORTANT: { className: "important", label: "Important" },
  WARNING: { className: "warning", label: "Warning" },
  CAUTION: { className: "caution", label: "Caution" },
};

export function enhanceAlerts(root: HTMLElement): void {
  for (const quote of root.querySelectorAll("blockquote")) {
    const first = quote.querySelector("p");
    if (!first) continue;
    const match = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i.exec(
      first.textContent ?? "",
    );
    if (!match) continue;
    const info = ALERT_TYPES[match[1].toUpperCase()];
    if (!info) continue;

    const walker = document.createTreeWalker(first, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const value = node.nodeValue ?? "";
      const found = value.search(/\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i);
      if (found >= 0) {
        const afterMarker = found + value.slice(found).indexOf("]") + 1;
        node.nodeValue = value.slice(afterMarker).replace(/^\s+/, "");
        break;
      }
      node = walker.nextNode();
    }

    quote.classList.add("alert", `alert-${info.className}`);
    const title = document.createElement("p");
    title.className = "alert-title";
    title.textContent = info.label;
    first.before(title);
    if (!first.textContent?.trim()) first.remove();
  }
}

export function enhanceLinks(root: HTMLElement): void {
  for (const link of root.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    const href = link.getAttribute("href") ?? "";
    if (!isSafeLinkHref(href)) {
      link.removeAttribute("href");
      link.classList.add("link-blocked");
      link.title = "Blocked unsafe link";
      continue;
    }
    link.setAttribute("rel", "noopener noreferrer");
    link.removeAttribute("target");
    link.classList.add(
      href.startsWith("#") ? "anchor-link" : /^(?:https?:|mailto:|tel:)/i.test(href)
        ? "external-link"
        : "local-link",
    );
  }
}

function placeholder(
  kind: "remote" | "blocked" | "missing",
  text: string,
  source?: string,
  alt?: string,
): HTMLElement {
  const box = document.createElement("span");
  box.className = `img-placeholder img-${kind}`;
  const label = document.createElement("span");
  label.className = "img-placeholder-text";
  label.textContent = text;
  box.append(label);
  if (alt) {
    const caption = document.createElement("span");
    caption.className = "img-placeholder-alt";
    caption.textContent = alt;
    box.append(caption);
  }
  if (kind === "remote" && source) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "remote-image-load";
    button.dataset.src = source;
    button.textContent = "Load remote image";
    box.append(button);
  }
  return box;
}

function configureImage(
  img: HTMLImageElement,
  src: string,
  remote: boolean,
): void {
  img.src = src;
  img.loading = "lazy";
  img.decoding = "async";
  img.referrerPolicy = "no-referrer";
  img.classList.add(remote ? "remote-image" : "local-image");
  img.addEventListener(
    "error",
    () => {
      img.classList.add("broken-image");
      const alt = img.alt || "image";
      const box = placeholder("missing", `Image unavailable: ${alt}`);
      img.replaceWith(box);
    },
    { once: true },
  );
}

export function enhanceImages(
  root: HTMLElement,
  docDir: string | null,
  policy: RemoteImagesPolicy,
): void {
  for (const element of [...root.querySelectorAll("img")]) {
    const src = element.getAttribute("src") ?? "";
    const alt = element.getAttribute("alt") ?? "";
    element.removeAttribute("src");

    const decision = classifyImage(src, docDir, policy);
    switch (decision.kind) {
      case "local":
        configureImage(element, localImageUrl(decision.path), false);
        break;
      case "data":
        configureImage(element, decision.url, false);
        break;
      case "remote":
        if (decision.policy === "allow") {
          configureImage(element, decision.url, true);
        } else {
          element.replaceWith(
            placeholder("remote", "Remote image not loaded", decision.url, alt),
          );
        }
        break;
      case "blocked":
        element.replaceWith(
          placeholder("blocked", `Image blocked: ${decision.reason}`, undefined, alt),
        );
        break;
    }
  }
}

export function enhanceTaskLists(root: HTMLElement): void {
  for (const input of root.querySelectorAll<HTMLInputElement>(
    'input[type="checkbox"]',
  )) {
    input.disabled = true;
    input.classList.add("task-checkbox");
  }
}

export function enhanceCodeBlocks(root: HTMLElement): void {
  for (const pre of root.querySelectorAll("pre")) {
    if (pre.querySelector(":scope > .code-copy")) continue;
    pre.classList.add("code-block");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "code-copy";
    button.title = "Copy code";
    button.setAttribute("aria-label", "Copy code");
    button.textContent = "copy";
    pre.append(button);
  }
}

let highlighterPromise: Promise<HLJSApi> | null = null;

function loadHighlighter(): Promise<HLJSApi> {
  highlighterPromise ??= import("highlight.js/lib/common").then(
    (module) => module.default,
  );
  return highlighterPromise;
}

const HIGHLIGHT_BUDGET_MS = 8;
const HIGHLIGHT_LANGUAGES = /^language-([\w+#-]+)$/;

/**
 * Highlight fenced code after the document has been rendered. The first paint
 * shows plain, escaped code; highlighter JS is only fetched when a document
 * actually contains a language-tagged fence, and work is split into small
 * slices so large documents stay responsive.
 */
export function highlightCodeBlocks(
  root: HTMLElement,
  canContinue: () => boolean = () => true,
): void {
  const pending = [
    ...root.querySelectorAll<HTMLElement>("pre > code[class*='language-']"),
  ].filter((code) => code.dataset.highlighted !== "1");
  if (pending.length === 0 || !canContinue()) return;

  const schedule = (callback: () => void): void => {
    const requestIdle = (
      window as typeof window & {
        requestIdleCallback?: (
          cb: () => void,
          options?: { timeout: number },
        ) => number;
      }
    ).requestIdleCallback;
    if (requestIdle) {
      requestIdle(callback, { timeout: 250 });
    } else {
      window.setTimeout(callback, 0);
    }
  };

  schedule(() => {
    void loadHighlighter()
      .then((hljs) => {
        const run = (): void => {
          const start = performance.now();
          while (pending.length > 0) {
            if (!canContinue()) return;
            const code = pending.shift();
            if (!code || !code.isConnected || code.dataset.highlighted === "1") {
              continue;
            }
            const match = [...code.classList]
              .map((name) => HIGHLIGHT_LANGUAGES.exec(name))
              .find((entry) => entry !== null);
            const language = match?.[1]?.toLowerCase() ?? "";
            code.dataset.highlighted = "1";
            if (!language || !hljs.getLanguage(language)) continue;
            try {
              const highlighted = hljs.highlight(code.textContent ?? "", {
                language,
                ignoreIllegals: true,
              }).value;
              code.innerHTML = highlighted;
              code.classList.add("hljs");
              code.parentElement?.classList.add("hljs");
            } catch {
              // Keep escaped source when highlighting fails.
            }
            if (performance.now() - start > HIGHLIGHT_BUDGET_MS) {
              schedule(run);
              return;
            }
          }
        };
        run();
      })
      .catch(() => {
        // Highlighting is an enhancement; escaped code remains readable.
      });
  });
}

export function enhanceTables(root: HTMLElement): void {
  for (const table of root.querySelectorAll("table")) {
    table.classList.add("content-table");
  }
}

export function enhanceContent(
  root: HTMLElement,
  docDir: string | null,
  policy: RemoteImagesPolicy,
  canHighlight: () => boolean = () => true,
): void {
  enhanceAlerts(root);
  enhanceLinks(root);
  enhanceImages(root, docDir, policy);
  enhanceTaskLists(root);
  enhanceCodeBlocks(root);
  enhanceTables(root);
  highlightCodeBlocks(root, canHighlight);
}
