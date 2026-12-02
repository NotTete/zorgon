import Mark from "mark.js";

export interface SearchState {
  query: string;
  total: number;
  current: number;
}

export class Search {
  private root: HTMLElement;
  private marker: Mark;
  private query = "";
  private hits: HTMLElement[] = [];
  private index = -1;
  private token = 0;
  private scrollToken = 0;
  private onChange: (state: SearchState) => void;

  constructor(root: HTMLElement, onChange: (state: SearchState) => void) {
    this.root = root;
    this.marker = new Mark(root);
    this.onChange = onChange;
  }

  getQuery(): string {
    return this.query;
  }

  state(): SearchState {
    return {
      query: this.query,
      total: this.hits.length,
      current: this.index,
    };
  }

  setQuery(query: string, jump = true): void {
    const next = query.trim();
    if (next === this.query && this.hits.length > 0) {
      if (jump && this.index < 0) this.goTo(0, true);
      return;
    }
    this.query = next;
    this.rebuild(jump);
  }

  refresh(jump = false): void {
    if (!this.query) return;
    this.rebuild(jump);
  }

  private rebuild(jump: boolean): void {
    const token = ++this.token;
    this.scrollToken += 1;
    this.marker.unmark({
      done: () => {
        if (token !== this.token) return;
        this.hits = [];
        this.index = -1;
        if (!this.query) {
          this.onChange(this.state());
          return;
        }
        this.marker.mark(this.query, {
          className: "search-hit",
          separateWordSearch: false,
          accuracy: "partially",
          caseSensitive: false,
          ignorePunctuation: [],
          exclude: [".code-copy", ".diagram-loading", ".alert-title"],
          done: () => {
            if (token !== this.token) return;
            this.hits = [
              ...this.root.querySelectorAll<HTMLElement>("mark.search-hit"),
            ];
            if (this.hits.length > 0) {
              this.index = 0;
              this.styleCurrent();
              if (jump) this.scrollToCurrent();
            }
            this.onChange(this.state());
          },
        });
      },
    });
  }

  clear(): void {
    this.query = "";
    this.token += 1;
    this.scrollToken += 1;
    this.marker.unmark();
    this.hits = [];
    this.index = -1;
    this.onChange(this.state());
  }

  next(direction: 1 | -1): boolean {
    if (this.hits.length === 0) return false;
    this.goTo((this.index + direction + this.hits.length) % this.hits.length, true);
    return true;
  }

  private goTo(index: number, scroll: boolean): void {
    if (this.hits.length === 0) return;
    this.hits[this.index]?.classList.remove("search-current");
    this.index = index;
    this.styleCurrent();
    if (scroll) this.scrollToCurrent();
    this.onChange(this.state());
  }

  private styleCurrent(): void {
    this.hits[this.index]?.classList.add("search-current");
  }

  private scrollToCurrent(): void {
    const hit = this.hits[this.index];
    if (!hit) return;
    const index = this.index;
    const token = ++this.scrollToken;
    const align = (): void => {
      if (
        token !== this.scrollToken ||
        this.index !== index ||
        !hit.isConnected
      ) {
        return;
      }
      hit.scrollIntoView({ block: "center", behavior: "auto" });
    };
    // Jump immediately, then correct while off-screen code blocks above the
    // match are laid out. This gives instant search feedback instead of a long
    // smooth animation through the whole document.
    align();
    requestAnimationFrame(align);
    window.setTimeout(align, 150);
    window.setTimeout(align, 400);
  }

  cancelPendingScroll(): void {
    this.scrollToken += 1;
  }
}
