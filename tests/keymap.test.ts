import { describe, expect, it } from "vitest";
import { Keymap } from "../src/ui/keymap";

function press(key: string, options: KeyboardEventInit = {}): KeyboardEvent {
  return new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options });
}

describe("keymap", () => {
  it("handles counts, sequences and simple bindings", () => {
    const actions: Array<[string, number]> = [];
    const keymap = new Keymap({}, (action, count) => actions.push([action, count]));

    expect(keymap.handle(press("5"))).toBe(true);
    expect(keymap.handle(press("j"))).toBe(true);
    expect(actions.at(-1)).toEqual(["scroll_down", 5]);

    keymap.handle(press("g"));
    keymap.handle(press("g"));
    expect(actions.at(-1)).toEqual(["top", 0]);

    keymap.handle(press("G"));
    expect(actions.at(-1)).toEqual(["bottom", 0]);

    keymap.handle(press("d", { ctrlKey: true }));
    expect(actions.at(-1)).toEqual(["half_page_down", 0]);

    keymap.handle(press("j", { ctrlKey: true }));
    expect(actions.at(-1)).toEqual(["history_back", 0]);

    keymap.handle(press("k", { ctrlKey: true }));
    expect(actions.at(-1)).toEqual(["history_forward", 0]);
  });

  it("uses configured bindings instead of defaults", () => {
    const actions: string[] = [];
    const keymap = new Keymap({ scroll_down: ["x"] }, (action) => actions.push(action));
    keymap.handle(press("j"));
    expect(actions).toHaveLength(0);
    keymap.handle(press("x"));
    expect(actions).toEqual(["scroll_down"]);
  });

  it("ignores input fields", () => {
    const actions: string[] = [];
    const keymap = new Keymap({}, (action) => actions.push(action));
    const input = document.createElement("input");
    document.body.append(input);
    const event = press("j");
    Object.defineProperty(event, "target", { value: input });
    expect(keymap.handle(event)).toBe(false);
    expect(actions).toHaveLength(0);
    input.remove();
  });
});
