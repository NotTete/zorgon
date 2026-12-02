import { describe, expect, it } from "vitest";
import { hashString, joinPosixPath, normalizePosixPath } from "../src/util";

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
