import { describe, expect, it } from "vitest";
import { Toc } from "../src/ui/toc";

function makeToc(): { toc: Toc; jumped: string[] } {
  const content = document.createElement("div");
  content.innerHTML =
    '<h1 id="first">First</h1><h2 id="second">Second</h2><h2 id="third">Third</h2>';
  const headings = [...content.querySelectorAll<HTMLElement>("h1,h2")];
  headings.forEach((heading, index) => {
    Object.defineProperty(heading, "offsetTop", { value: index * 500 });
  });
  Object.defineProperty(window, "scrollY", {
    configurable: true,
    value: 0,
  });
  const panel = document.createElement("aside");
  const nav = document.createElement("nav");
  const jumped: string[] = [];
  const toc = new Toc({
    content,
    panel,
    nav,
    onNavigate: (id) => jumped.push(id),
  });
  toc.build();
  toc.select("first");
  return { toc, jumped };
}

function press(key: string, options: KeyboardEventInit = {}): KeyboardEvent {
  return new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...options,
  });
}

describe("TOC keyboard navigation", () => {
  it("moves with j/k and jumps with Enter", () => {
    const { toc, jumped } = makeToc();
    expect(toc.selectedId()).toBe("first");

    expect(toc.handleKey(press("j"))).toBe(true);
    expect(toc.selectedId()).toBe("second");

    expect(toc.handleKey(press("2"))).toBe(true);
    expect(toc.handleKey(press("j"))).toBe(true);
    expect(toc.selectedId()).toBe("first");

    expect(toc.handleKey(press("ArrowUp"))).toBe(true);
    expect(toc.selectedId()).toBe("third");

    toc.toggle(true);
    toc.select("third");
    expect(toc.handleKey(press("Enter"))).toBe(true);
    expect(jumped).toEqual(["third"]);
    expect(toc.isOpen()).toBe(false);
  });

  it("leaves Tab to the keymap so it toggles the panel", () => {
    const { toc } = makeToc();
    expect(toc.handleKey(press("Tab"))).toBe(false);
    expect(toc.handleKey(press("ISO_Left_Tab", { shiftKey: true }))).toBe(
      false,
    );
    expect(toc.selectedId()).toBe("first");
  });

  it("finds the previous heading when already at a heading", () => {
    const content = document.createElement("div");
    content.innerHTML =
      '<h1 id="first">First</h1><h2 id="second">Second</h2><h2 id="third">Third</h2>';
    const headings = [
      ...content.querySelectorAll<HTMLElement>("h1,h2"),
    ];
    Object.defineProperty(headings[0], "offsetTop", { value: 0 });
    Object.defineProperty(headings[1], "offsetTop", { value: 500 });
    Object.defineProperty(headings[2], "offsetTop", { value: 1000 });
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      value: 484,
    });

    const toc = new Toc({
      content,
      panel: document.createElement("aside"),
      nav: document.createElement("nav"),
      onNavigate: () => undefined,
    });
    toc.build();
    expect(toc.nextHeading(-1)).toBe("first");
    expect(toc.nextHeading(1)).toBe("third");
  });

  it("ignores modified keys other than Shift", () => {
    const { toc } = makeToc();
    expect(toc.handleKey(press("j", { ctrlKey: true }))).toBe(false);
    expect(toc.selectedId()).toBe("first");
  });
});
