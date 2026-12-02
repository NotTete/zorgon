interface RenderRequest {
  type: "zorgon-diagram-render";
  id: number;
  code: string;
  theme: Record<string, string>;
  width: number;
}

interface MermaidResult {
  svg: string;
}

const stageElement = document.querySelector<HTMLElement>("#stage");
if (!stageElement) throw new Error("diagram stage missing");
const stage: HTMLElement = stageElement;

function purgeTauriGlobals(): boolean {
  const names = [
    "__TAURI_INTERNALS__",
    "__TAURI__",
    "__TAURI_INVOKE__",
    "__TAURI_METADATA__",
    "ipc",
  ];
  let found = false;
  for (const name of names) {
    try {
      if (name in window) {
        found = true;
        delete (window as unknown as Record<string, unknown>)[name];
        if (name in window) {
          Object.defineProperty(window, name, {
            value: undefined,
            configurable: true,
          });
        }
      }
    } catch {
      // Ignore non-configurable globals; Mermaid has no direct reference to them.
    }
  }
  return found;
}

const ipcExposed = purgeTauriGlobals();
let parentAccessible = false;
try {
  parentAccessible = Boolean(window.parent.document);
} catch {
  parentAccessible = false;
}

function cleanTheme(input: unknown): Record<string, string> {
  if (!input || typeof input !== "object") return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(input)) {
    if (!/^[a-zA-Z0-9]+$/.test(key)) continue;
    if (typeof value !== "string" || value.length > 64) continue;
    out[key] = value;
  }
  return out;
}

function unsafeMermaid(code: string): string | null {
  if (code.length > 100_000) return "Diagram source is too large";
  if (/%%\{/.test(code)) return "Mermaid init directives are blocked";
  if (/^\s*click\s+/im.test(code)) return "Mermaid click directives are blocked";
  if (/^\s*(?:call|callback)\s+/im.test(code)) return "Mermaid callbacks are blocked";
  return null;
}

const mermaidPromise = (async () => {
  const module = await import("mermaid");
  return module.default;
})();

function postResult(message: Record<string, unknown>): void {
  window.parent.postMessage({ type: "zorgon-diagram-result", ...message }, "*");
}

async function handleRender(request: RenderRequest): Promise<void> {
  const id = request.id;
  const code = typeof request.code === "string" ? request.code : "";
  const unsafe = unsafeMermaid(code);
  if (unsafe) {
    postResult({ id, error: unsafe, height: 0 });
    return;
  }

  try {
    const mermaid = await mermaidPromise;
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      htmlLabels: false,
      theme: "base",
      themeVariables: cleanTheme(request.theme),
      fontFamily: "sans-serif",
      maxTextSize: 50_000,
      maxEdges: 500,
      flowchart: { htmlLabels: false, useMaxWidth: true },
      sequence: { useMaxWidth: true },
      gantt: { useMaxWidth: true },
    });

    if (typeof request.width === "number") {
      document.documentElement.style.width = `${Math.max(
        320,
        Math.min(1600, request.width),
      )}px`;
    }

    stage.replaceChildren();
    const renderId = `zorgon-mermaid-${id}-${Date.now()}`;
    const result = (await mermaid.render(renderId, code)) as MermaidResult;
    if (!result.svg || result.svg.length > 4 * 1024 * 1024) {
      throw new Error("Mermaid produced an invalid or oversized SVG");
    }
    stage.innerHTML = result.svg;
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      requestAnimationFrame(() => requestAnimationFrame(finish));
      window.setTimeout(finish, 120);
    });
    const height = Math.ceil(stage.getBoundingClientRect().height + 16);
    postResult({ id, svg: result.svg, height });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    postResult({ id, error: message.slice(0, 4000), height: 0 });
  } finally {
    document
      .querySelectorAll(`[id^="zorgon-mermaid-${id}"]`)
      .forEach((el) => el.remove());
  }
}

window.addEventListener("message", (event: MessageEvent) => {
  if (event.source !== window.parent) return;
  const data = event.data as RenderRequest;
  if (!data || data.type !== "zorgon-diagram-render") return;
  if (typeof data.id !== "number") return;
  void handleRender(data);
});

window.parent.postMessage(
  { type: "zorgon-diagram-ready", ipc: ipcExposed, parentAccessible },
  "*",
);
