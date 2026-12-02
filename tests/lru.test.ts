import { describe, expect, it } from "vitest";
import { LruCache } from "../src/ui/lru";

describe("LruCache", () => {
  it("evicts the least recently used entry and refreshes reads", () => {
    const cache = new LruCache<string, string>(2, 1024, (value) => value.length);
    cache.set("a", "a");
    cache.set("b", "b");
    expect(cache.get("a")).toBe("a");
    cache.set("c", "c");
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe("a");
    expect(cache.get("c")).toBe("c");
    expect(cache.size).toBe(2);
  });

  it("evicts by total weight", () => {
    const cache = new LruCache<string, string>(10, 10, (value) => value.length);
    cache.set("a", "123456");
    cache.set("b", "12345");
    expect(cache.size).toBe(1);
    expect(cache.get("a")).toBeUndefined();
    expect(cache.weight).toBe(5);
    cache.delete("b");
    expect(cache.weight).toBe(0);
  });

  it("keeps a single entry that exceeds the weight budget", () => {
    const cache = new LruCache<string, string>(4, 2, (value) => value.length);
    cache.set("large", "12345");
    expect(cache.get("large")).toBe("12345");
  });
});
