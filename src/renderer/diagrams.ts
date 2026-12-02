import { invoke } from "@tauri-apps/api/core";
import { graphvizTheme, mermaidThemeVariables } from "../themes";
import type { DiagramSpec, Theme } from "../types";
import { clamp, hashString } from "../util";
import { sanitizeSvg, styleMermaidSvg } from "./sanitize";

interface PlaceholderState {
  spec: DiagramSpec;
  element: HTMLElement;
  status: "idle" | "loading" | "done" | "error";
  visible: boolean;
}

interface PendingRender {
  resolve: (svg: string, height: number) => void;
  reject: (error: Error) => void;
  timer: number;
}

interface DiagramResultMessage {
  type: "mdview-diagram-result";
  id: number;
  svg?: string;
  height?: number;
  error?: string;
}

interface DiagramReadyMessage {
  type: "mdview-diagram-ready";
  ipc?: boolean;
  parentAccessible?: boolean;
}

type DiagramMessage = DiagramResultMessage | DiagramReadyMessage;

const WORKER_READY_TIMEOUT = 8000;
const RENDER_TIMEOUT = 12000;

export class DiagramRenderer {
  private container: HTMLElement;
  private workerUrl: string;
  private getTheme: () => Theme;
  private placeholders = new Map<number, PlaceholderState>();
  private cache = new Map<string, string>();
  private observer: IntersectionObserver | null = null;
  private worker: HTMLIFrameElement | null = null;
  private workerPromise: Promise<HTMLIFrameElement> | null = null;
  private workerReady = false;
  private workerReadyResolve: ((iframe: HTMLIFrameElement) => void) | null = null;
  private workerReadyReject: ((error: Error) => void) | null = null;
  private pending = new Map<number, PendingRender>();
  private renderSeq = 0;
  private destroyed = false;
  private securityWarned = false;

  constructor(
    container: HTMLElement,
    specs: DiagramSpec[],
    workerUrl: string,
    getTheme: () => Theme,
  ) {
    this.container = container;
    this.workerUrl = workerUrl;
    this.getTheme = getTheme;

    for (const spec of specs) {
      const element = container.querySelector<HTMLElement>(
        `.diagram[data-diagram-id="${spec.id}"]`,
      );
      if (!element) continue;
      this.placeholders.set(spec.id, {
        spec,
        element,
        status: "idle",
        visible: false,
      });
    }

    window.addEventListener("message", this.onMessage);
    if (this.placeholders.size === 0) return;

    if ("IntersectionObserver" in window) {
      this.observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const id = Number(
              (entry.target as HTMLElement).dataset.diagramId ?? "-1",
            );
            const state = this.placeholders.get(id);
            if (!state) continue;
            state.visible = true;
            void this.renderState(state);
          }
        },
        { rootMargin: "800px 0px", threshold: 0 },
      );
      for (const state of this.placeholders.values()) {
        this.observer.observe(state.element);
      }
    } else {
      for (const state of this.placeholders.values()) {
        state.visible = true;
        void this.renderState(state);
      }
    }
  }

  private onMessage = (event: MessageEvent): void => {
    if (!this.worker || event.source !== this.worker.contentWindow) return;
    const data = event.data as DiagramMessage;
    if (!data || typeof data !== "object") return;

    if (data.type === "mdview-diagram-ready") {
      this.workerReady = true;
      if (data.parentAccessible) {
        console.error("mdview: diagram sandbox can access the parent document");
      }
      if (data.ipc && !this.securityWarned) {
        this.securityWarned = true;
        console.warn(
          "mdview: diagram frame found Tauri globals; they were removed before Mermaid loaded",
        );
      }
      this.workerReadyResolve?.(this.worker);
      this.workerReadyResolve = null;
      this.workerReadyReject = null;
      return;
    }

    if (data.type !== "mdview-diagram-result") return;
    const pending = this.pending.get(data.id);
    if (!pending) return;
    this.pending.delete(data.id);
    window.clearTimeout(pending.timer);
    if (data.error) {
      pending.reject(new Error(data.error));
    } else if (data.svg) {
      pending.resolve(data.svg, data.height ?? 0);
    } else {
      pending.reject(new Error("Diagram renderer returned no SVG"));
    }
  };

  private ensureWorker(): Promise<HTMLIFrameElement> {
    if (this.workerPromise) return this.workerPromise;
    this.workerPromise = new Promise((resolve, reject) => {
      const iframe = document.createElement("iframe");
      iframe.className = "diagram-worker";
      iframe.title = "Isolated diagram renderer";
      // A separate origin keeps the frame isolated while still allowing
      // WebKitGTK to load module scripts and evaluate the frame's CSP.
      const separateOrigin = this.workerUrl.startsWith("diagram:");
      const browserPreview = !("__TAURI_INTERNALS__" in window);
      iframe.setAttribute(
        "sandbox",
        separateOrigin || browserPreview
          ? "allow-scripts allow-same-origin"
          : "allow-scripts",
      );
      iframe.setAttribute("aria-hidden", "true");
      iframe.tabIndex = -1;
      iframe.src = this.workerUrl;
      this.worker = iframe;
      this.workerReadyResolve = resolve;
      this.workerReadyReject = reject;
      iframe.addEventListener("error", () => {
        console.warn("mdview: could not load the diagram sandbox", this.workerUrl);
      });
      document.body.append(iframe);

      window.setTimeout(() => {
        if (this.workerReady || this.destroyed) return;
        this.workerReadyReject?.(
          new Error(
            "The diagram sandbox did not start (run `npm run build` so dist/diagram.html exists)",
          ),
        );
        this.workerReadyResolve = null;
        this.workerReadyReject = null;
      }, WORKER_READY_TIMEOUT);
    });
    return this.workerPromise;
  }

  private cacheKey(spec: DiagramSpec, theme: Theme): string {
    return `${spec.kind}:${theme.name}:${hashString(spec.source)}`;
  }

  private async renderState(state: PlaceholderState): Promise<void> {
    if (this.destroyed || state.status === "loading" || state.status === "done") {
      return;
    }
    const theme = this.getTheme();
    const key = this.cacheKey(state.spec, theme);
    const cached = this.cache.get(key);
    if (cached) {
      this.showSvg(state, cached);
      return;
    }

    state.status = "loading";
    this.showLoading(state, state.spec.kind);
    try {
      const svg =
        state.spec.kind === "mermaid"
          ? await this.renderMermaid(state.spec, theme)
          : await this.renderGraphviz(state.spec, theme);
      const sanitized = sanitizeSvg(svg);
      if (!sanitized) throw new Error("Diagram SVG failed sanitization");
      const clean =
        state.spec.kind === "mermaid"
          ? styleMermaidSvg(sanitized, theme, `mdview-mermaid-${state.spec.id}`)
          : sanitized;
      if (this.destroyed) return;
      this.cache.set(key, clean);
      this.showSvg(state, clean);
    } catch (err) {
      if (this.destroyed) return;
      state.status = "error";
      this.showError(state, err instanceof Error ? err.message : String(err));
    }
  }

  private async renderMermaid(spec: DiagramSpec, theme: Theme): Promise<string> {
    const iframe = await this.ensureWorker();
    const id = ++this.renderSeq;
    const width = clamp(this.container.clientWidth || 900, 320, 1400);
    iframe.style.width = `${width}px`;
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id);
        reject(
          new Error(`Mermaid rendering timed out after ${RENDER_TIMEOUT / 1000}s`),
        );
      }, RENDER_TIMEOUT);
      this.pending.set(id, {
        resolve: (svg) => resolve(svg),
        reject,
        timer,
      });
      iframe.contentWindow?.postMessage(
        {
          type: "mdview-diagram-render",
          id,
          code: spec.source,
          theme: mermaidThemeVariables(theme),
          width,
        },
        "*",
      );
    });
  }

  private async renderGraphviz(spec: DiagramSpec, theme: Theme): Promise<string> {
    return invoke<string>("render_graphviz", {
      source: spec.source,
      theme: graphvizTheme(theme),
    });
  }

  private showLoading(state: PlaceholderState, kind: string): void {
    state.element.replaceChildren();
    const loading = document.createElement("div");
    loading.className = "diagram-loading";
    loading.textContent = `Rendering ${kind}…`;
    state.element.append(loading);
  }

  private showSvg(state: PlaceholderState, svg: string): void {
    state.status = "done";
    state.element.replaceChildren();
    state.element.classList.add("diagram-rendered");
    const wrapper = document.createElement("div");
    wrapper.className = "diagram-svg";
    wrapper.innerHTML = svg;
    state.element.append(wrapper);
  }

  private showError(state: PlaceholderState, message: string): void {
    state.element.replaceChildren();
    state.element.classList.add("diagram-failed");
    const error = document.createElement("div");
    error.className = "diagram-error";
    error.textContent = `${state.spec.kind} error: ${message}`;
    const details = document.createElement("details");
    details.className = "diagram-source";
    const summary = document.createElement("summary");
    summary.textContent = `${state.spec.kind} source`;
    const pre = document.createElement("pre");
    const code = document.createElement("code");
    code.textContent = state.spec.source;
    pre.append(code);
    details.append(summary, pre);
    state.element.append(error, details);
  }

  rerender(): void {
    if (this.destroyed) return;
    for (const state of this.placeholders.values()) {
      if (state.status === "done" || state.status === "error") {
        state.status = "idle";
        state.element.classList.remove("diagram-rendered", "diagram-failed");
      }
      if (state.visible) void this.renderState(state);
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.observer?.disconnect();
    this.observer = null;
    window.removeEventListener("message", this.onMessage);
    for (const pending of this.pending.values()) {
      window.clearTimeout(pending.timer);
      pending.reject(new Error("Diagram renderer destroyed"));
    }
    this.pending.clear();
    this.workerReadyReject?.(new Error("Diagram renderer destroyed"));
    this.workerReadyResolve = null;
    this.workerReadyReject = null;
    this.worker?.remove();
    this.worker = null;
    this.workerPromise = null;
  }
}
