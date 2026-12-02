import { beforeEach, describe, expect, it, vi } from "vitest";
import { Search } from "../src/ui/search";
import type { SearchState } from "../src/ui/search";

describe("search", () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("marks all matches and navigates with wraparound", () => {
    const root = document.createElement("div");
    root.innerHTML = "<p>foo bar foo</p><p>FOO</p>";
    const states: SearchState[] = [];
    const search = new Search(root, (state) => states.push(state));

    search.setQuery("foo", false);
    expect(search.state().total).toBe(3);
    expect(root.querySelectorAll("mark.search-hit")).toHaveLength(3);
    expect(root.querySelectorAll("mark.search-current")).toHaveLength(1);

    search.next(1);
    search.next(1);
    expect(search.state().current).toBe(2);
    search.next(1);
    expect(search.state().current).toBe(0);
    search.next(-1);
    expect(search.state().current).toBe(2);
    expect(states.at(-1)?.total).toBe(3);
  });

  it("clears marks", () => {
    const root = document.createElement("div");
    root.innerHTML = "<p>alpha beta</p>";
    const search = new Search(root, () => undefined);
    search.setQuery("alpha", false);
    expect(root.querySelectorAll("mark.search-hit")).toHaveLength(1);
    search.clear();
    expect(root.querySelectorAll("mark.search-hit")).toHaveLength(0);
    expect(search.state().query).toBe("");
  });
});
