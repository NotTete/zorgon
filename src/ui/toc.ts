export interface TocOptions {
  content: HTMLElement;
  panel: HTMLElement;
  nav: HTMLElement;
  onNavigate: (id: string) => void;
}

export class Toc {
  private content: HTMLElement;
  private panel: HTMLElement;
  private nav: HTMLElement;
  private onNavigate: (id: string) => void;
  private headings: HTMLElement[] = [];
  private offsets: number[] = [];
  private items = new Map<string, HTMLLIElement>();
  private active: string | null = null;
  private activeElement: HTMLElement | null = null;
  private selected: string | null = null;
  private count = "";
  private refreshScheduled = false;

  constructor(options: TocOptions) {
    this.content = options.content;
    this.panel = options.panel;
    this.nav = options.nav;
    this.onNavigate = options.onNavigate;
    if ("ResizeObserver" in window) {
      const observer = new ResizeObserver(() => {
        this.scheduleOffsetRefresh();
      });
      observer.observe(this.content);
    }
    this.nav.addEventListener("click", (event) => {
      const target = event.target as HTMLElement;
      const link = target.closest<HTMLAnchorElement>("a[data-heading-id]");
      if (!link) return;
      event.preventDefault();
      const id = link.dataset.headingId;
      if (id) {
        this.select(id, false);
        this.onNavigate(id);
      }
    });
  }

  build(): void {
    this.nav.replaceChildren();
    this.items.clear();
    this.selected = null;
    this.count = "";
    this.headings = [...this.content.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")].filter(
      (heading) => Boolean(heading.id),
    );

    if (this.headings.length === 0) {
      this.panel.hidden = true;
      this.active = null;
      this.activeElement = null;
      this.offsets = [];
      return;
    }

    const list = document.createElement("ul");
    list.className = "toc-list";
    for (const heading of this.headings) {
      const item = document.createElement("li");
      const level = Number(heading.tagName.slice(1));
      item.className = `toc-item toc-level-${level}`;
      item.style.setProperty("--toc-level", String(level - 1));
      const link = document.createElement("a");
      link.href = `#${heading.id}`;
      link.dataset.headingId = heading.id;
      link.textContent = heading.textContent?.trim() || heading.id;
      item.append(link);
      list.append(item);
      this.items.set(heading.id, item);
    }
    this.nav.append(list);
    this.refreshOffsets();
    if (this.isOpen()) {
      this.select(this.active ?? this.headings[0]?.id ?? null, false);
    }
  }

  private scheduleOffsetRefresh(): void {
    if (this.refreshScheduled) return;
    this.refreshScheduled = true;
    requestAnimationFrame(() => {
      this.refreshScheduled = false;
      this.refreshOffsets();
    });
  }

  private refreshOffsets(): void {
    this.offsets = this.headings.map((heading) => heading.offsetTop);
    this.updateActive();
  }

  toggle(force?: boolean): boolean {
    const open = force ?? this.panel.hidden;
    if (open && this.headings.length === 0) {
      this.panel.hidden = true;
      return false;
    }
    this.panel.hidden = !open;
    if (open) {
      this.updateActive();
      this.select(this.active ?? this.headings[0]?.id ?? null);
    } else {
      this.count = "";
    }
    return open;
  }

  isOpen(): boolean {
    return !this.panel.hidden;
  }

  hasHeadings(): boolean {
    return this.headings.length > 0;
  }

  updateActive(): void {
    if (this.headings.length === 0 || this.offsets.length === 0) return;
    const y = window.scrollY + 120;
    let low = 0;
    let high = this.offsets.length - 1;
    let index = 0;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (this.offsets[middle] <= y) {
        index = middle;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }
    const current = this.headings[index];
    this.activeElement = current;
    if (current.id === this.active) return;
    if (this.active) this.items.get(this.active)?.classList.remove("active");
    this.active = current.id;
    this.items.get(current.id)?.classList.add("active");

    const item = this.items.get(current.id);
    if (item && this.isOpen()) {
      const navRect = this.nav.getBoundingClientRect();
      const itemRect = item.getBoundingClientRect();
      if (itemRect.top < navRect.top || itemRect.bottom > navRect.bottom) {
        this.nav.scrollTop += itemRect.top - navRect.top - navRect.height / 3;
      }
    }
  }

  activeId(): string | null {
    return this.active;
  }

  activeText(): string | null {
    return this.activeElement?.textContent?.trim() ?? null;
  }

  headingAt(index: number): string | null {
    return this.headings[index]?.id ?? null;
  }

  selectedId(): string | null {
    return this.selected;
  }

  select(id: string | null, reveal = true): void {
    if (!id || !this.items.has(id)) return;
    if (this.selected) {
      this.items.get(this.selected)?.classList.remove("selected");
    }
    this.selected = id;
    const item = this.items.get(id);
    item?.classList.add("selected");
    if (reveal) this.reveal(item);
  }

  moveSelected(delta: 1 | -1): string | null {
    const ids = this.headings.map((heading) => heading.id);
    if (ids.length === 0) return null;
    const index = this.selected ? ids.indexOf(this.selected) : -1;
    const next =
      index < 0
        ? delta > 0
          ? 0
          : ids.length - 1
        : (index + delta + ids.length) % ids.length;
    this.select(ids[next]);
    return ids[next];
  }

  handleKey(event: KeyboardEvent): boolean {
    if (event.ctrlKey || event.altKey || event.metaKey) return false;
    if (/^[0-9]$/.test(event.key)) {
      this.count += event.key;
      return true;
    }

    const times = Math.min(
      100,
      Math.max(1, Number.parseInt(this.count || "1", 10)),
    );
    const reset = (): void => {
      this.count = "";
    };

    switch (event.key) {
      case "j":
      case "ArrowDown":
        for (let i = 0; i < times; i += 1) this.moveSelected(1);
        reset();
        return true;
      case "k":
      case "ArrowUp":
        for (let i = 0; i < times; i += 1) this.moveSelected(-1);
        reset();
        return true;
      case "Enter": {
        const id = this.selectedId();
        if (id) {
          this.onNavigate(id);
          this.toggle(false);
        }
        reset();
        return true;
      }
      default:
        reset();
        return false;
    }
  }

  private reveal(item?: HTMLLIElement): void {
    if (!item) return;
    const navRect = this.nav.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();
    if (itemRect.top < navRect.top || itemRect.bottom > navRect.bottom) {
      this.nav.scrollTop +=
        itemRect.top - navRect.top - navRect.height / 2 + itemRect.height / 2;
    }
  }

  private indexAt(y: number): number {
    let low = 0;
    let high = this.offsets.length - 1;
    let index = 0;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (this.offsets[middle] <= y) {
        index = middle;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }
    return index;
  }

  private firstAbove(limit: number): number {
    let low = 0;
    let high = this.offsets.length - 1;
    let result = -1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (this.offsets[middle] > limit) {
        result = middle;
        high = middle - 1;
      } else {
        low = middle + 1;
      }
    }
    return result;
  }

  private lastBelow(limit: number): number {
    let low = 0;
    let high = this.offsets.length - 1;
    let result = -1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (this.offsets[middle] < limit) {
        result = middle;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }
    return result;
  }

  nearestHeadingId(): string | null {
    if (this.headings.length === 0 || this.offsets.length === 0) return null;
    return this.headings[this.indexAt(window.scrollY + 100)].id;
  }

  scrollToHeading(id: string, smooth = false): boolean {
    if (!id) return false;
    const target = this.content.querySelector<HTMLElement>(
      `[id="${CSS.escape(id)}"]`,
    );
    if (!target) return false;
    const top = window.scrollY + target.getBoundingClientRect().top - 16;
    window.scrollTo({ top, behavior: smooth ? "smooth" : "auto" });
    return true;
  }

  nextHeading(direction: 1 | -1): string | null {
    if (this.headings.length === 0 || this.offsets.length === 0) return null;
    const y = window.scrollY + 16;
    const index =
      direction > 0 ? this.firstAbove(y + 2) : this.lastBelow(y - 2);
    return index >= 0 ? this.headings[index].id : null;
  }
}
