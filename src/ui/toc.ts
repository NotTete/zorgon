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
  private items = new Map<string, HTMLLIElement>();
  private active: string | null = null;

  constructor(options: TocOptions) {
    this.content = options.content;
    this.panel = options.panel;
    this.nav = options.nav;
    this.onNavigate = options.onNavigate;
    this.nav.addEventListener("click", (event) => {
      const target = event.target as HTMLElement;
      const link = target.closest<HTMLAnchorElement>("a[data-heading-id]");
      if (!link) return;
      event.preventDefault();
      const id = link.dataset.headingId;
      if (id) this.onNavigate(id);
    });
  }

  build(): void {
    this.nav.replaceChildren();
    this.items.clear();
    this.headings = [...this.content.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")].filter(
      (heading) => Boolean(heading.id),
    );

    if (this.headings.length === 0) {
      this.panel.hidden = true;
      this.active = null;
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
    this.updateActive();
  }

  toggle(force?: boolean): boolean {
    const open = force ?? this.panel.hidden;
    if (open && this.headings.length === 0) {
      this.panel.hidden = true;
      return false;
    }
    this.panel.hidden = !open;
    if (open) this.updateActive();
    return open;
  }

  isOpen(): boolean {
    return !this.panel.hidden;
  }

  hasHeadings(): boolean {
    return this.headings.length > 0;
  }

  updateActive(): void {
    if (this.headings.length === 0) return;
    const y = window.scrollY + 120;
    let current = this.headings[0];
    for (const heading of this.headings) {
      if (heading.offsetTop <= y) current = heading;
      else break;
    }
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

  nearestHeadingId(): string | null {
    if (this.headings.length === 0) return null;
    const target = window.scrollY + 100;
    let current = this.headings[0];
    for (const heading of this.headings) {
      if (heading.offsetTop <= target) current = heading;
      else break;
    }
    return current.id;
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
    if (this.headings.length === 0) return null;
    const y = window.scrollY + 120;
    if (direction > 0) {
      for (const heading of this.headings) {
        if (heading.offsetTop > y + 2) return heading.id;
      }
      return null;
    }
    let previous: string | null = null;
    for (const heading of this.headings) {
      if (heading.offsetTop < y - 2) previous = heading.id;
      else break;
    }
    return previous;
  }
}
