import { describe, expect, it } from "vitest";
import {
  cssFontFamily,
  fontStack,
  hashString,
  joinPosixPath,
  normalizePosixPath,
} from "../src/util";

describe("path helpers", () => {
  it("normalizes POSIX paths", () => {
    expect(normalizePosixPath("/a/./b/../c")).toBe("/a/c");
    expect(joinPosixPath("/docs/sub", "../img/a.png")).toBe("/docs/img/a.png");
    expect(joinPosixPath("", "notes/a.md")).toBe("notes/a.md");
  });
});

describe("hashString", () => {
  it("is deterministic and changes with input", () => {
    expect(hashString("abc")).toBe(hashString("abc"));
    expect(hashString("abc")).not.toBe(hashString("abd"));
    expect(hashString("abc")).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe("fontStack", () => {
  it("quotes family names that are not valid CSS identifiers", () => {
    expect(cssFontFamily("Source Serif 4")).toBe('"Source Serif 4"');
    expect(fontStack("Source Serif 4", "system-ui, sans-serif")).toBe(
      '"Source Serif 4", system-ui, sans-serif',
    );
  });

  it("leaves generic families and valid identifier sequences unquoted", () => {
    expect(fontStack("system-ui", "sans-serif")).toBe("system-ui, sans-serif");
    expect(fontStack("JetBrains Mono", "monospace")).toBe(
      "JetBrains Mono, monospace",
    );
  });

  it("handles explicit stacks and already-quoted names", () => {
    expect(fontStack("Inter, sans-serif", "serif")).toBe(
      "Inter, sans-serif, serif",
    );
    expect(fontStack('"Source Serif 4"', "sans-serif")).toBe(
      '"Source Serif 4", sans-serif',
    );
  });

  it("escapes quotes and falls back for an empty family", () => {
    expect(cssFontFamily('Foo "Bar"')).toBe('"Foo \\"Bar\\""');
    expect(fontStack("  ", "sans-serif")).toBe("sans-serif");
  });
});
