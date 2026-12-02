export class Lightbox {
  private overlay: HTMLElement;
  private image: HTMLImageElement;
  private scale = 1;
  private panX = 0;
  private panY = 0;
  private dragging = false;
  private dragStart: { x: number; y: number; panX: number; panY: number } | null =
    null;

  constructor(overlay: HTMLElement, image: HTMLImageElement) {
    this.overlay = overlay;
    this.image = image;
    this.overlay.addEventListener("click", (event) => {
      if (event.target === this.overlay) this.close();
    });
    this.overlay.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        this.zoom(event.deltaY < 0 ? 1.1 : 0.9);
      },
      { passive: false },
    );
    this.image.addEventListener("pointerdown", (event) => {
      this.dragging = true;
      this.dragStart = {
        x: event.clientX,
        y: event.clientY,
        panX: this.panX,
        panY: this.panY,
      };
      this.image.setPointerCapture(event.pointerId);
    });
    this.image.addEventListener("pointermove", (event) => {
      if (!this.dragging || !this.dragStart) return;
      this.panX = this.dragStart.panX + event.clientX - this.dragStart.x;
      this.panY = this.dragStart.panY + event.clientY - this.dragStart.y;
      this.apply();
    });
    this.image.addEventListener("pointerup", () => {
      this.dragging = false;
      this.dragStart = null;
    });
  }

  isOpen(): boolean {
    return !this.overlay.hidden;
  }

  open(src: string, alt: string): void {
    this.image.src = src;
    this.image.alt = alt;
    this.scale = 1;
    this.panX = 0;
    this.panY = 0;
    this.overlay.hidden = false;
    document.body.classList.add("lightbox-open");
    this.apply();
  }

  close(): void {
    if (this.overlay.hidden) return;
    this.overlay.hidden = true;
    this.image.removeAttribute("src");
    document.body.classList.remove("lightbox-open");
  }

  handleKey(event: KeyboardEvent): boolean {
    if (!this.isOpen()) return false;
    if (event.key === "Escape" || event.key === "q") {
      this.close();
      return true;
    }
    if (event.key === "+" || event.key === "=") {
      this.zoom(1.1);
      return true;
    }
    if (event.key === "-") {
      this.zoom(0.9);
      return true;
    }
    if (event.key === "0") {
      this.scale = 1;
      this.panX = 0;
      this.panY = 0;
      this.apply();
      return true;
    }
    if (event.key === "ArrowLeft") {
      this.panX += 60;
      this.apply();
      return true;
    }
    if (event.key === "ArrowRight") {
      this.panX -= 60;
      this.apply();
      return true;
    }
    if (event.key === "ArrowUp") {
      this.panY += 60;
      this.apply();
      return true;
    }
    if (event.key === "ArrowDown") {
      this.panY -= 60;
      this.apply();
      return true;
    }
    return false;
  }

  private zoom(factor: number): void {
    this.scale = Math.min(8, Math.max(0.2, this.scale * factor));
    this.apply();
  }

  private apply(): void {
    this.image.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.scale})`;
  }
}
