export class Statusline {
  private file: HTMLElement;
  private heading: HTMLElement;
  private position: HTMLElement;
  private zoom: HTMLElement;
  private search: HTMLElement;
  private messageEl: HTMLElement;
  private messageTimer: number | null = null;

  constructor(root: HTMLElement = document.body) {
    this.file = root.querySelector("#st-file") as HTMLElement;
    this.heading = root.querySelector("#st-heading") as HTMLElement;
    this.position = root.querySelector("#st-pos") as HTMLElement;
    this.zoom = root.querySelector("#st-zoom") as HTMLElement;
    this.search = root.querySelector("#st-search") as HTMLElement;
    this.messageEl = root.querySelector("#st-message") as HTMLElement;
  }

  setFile(name: string, dirty = false): void {
    this.file.textContent = `${dirty ? "● " : ""}${name}`;
    this.file.title = name;
  }

  setHeading(text: string | null): void {
    const value = text ?? "";
    if (this.heading.textContent === value) return;
    this.heading.textContent = value;
    this.heading.title = value;
  }

  setPosition(fraction: number): void {
    const percent = Math.round(Math.min(1, Math.max(0, fraction)) * 100);
    const value = `${percent}%`;
    if (this.position.textContent === value) return;
    this.position.textContent = value;
  }

  setZoom(zoom: number): void {
    this.zoom.textContent = `${Math.round(zoom * 100)}%`;
  }

  setSearch(current: number, total: number): void {
    const value = total > 0 ? `${Math.max(current + 1, 1)}/${total}` : "";
    if (this.search.textContent === value) return;
    this.search.textContent = value;
  }

  message(text: string, timeout = 4000): void {
    this.messageEl.textContent = text;
    if (this.messageTimer !== null) window.clearTimeout(this.messageTimer);
    if (timeout > 0) {
      this.messageTimer = window.setTimeout(() => {
        this.messageEl.textContent = "";
        this.messageTimer = null;
      }, timeout);
    }
  }

  setVisible(visible: boolean): void {
    document.documentElement.classList.toggle("statusline-hidden", !visible);
  }
}
