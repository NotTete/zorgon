import { describe, expect, it } from "vitest";
import { classifyImage, isSafeLinkHref, localImageUrl } from "../src/links";

describe("image policy", () => {
  it("resolves relative images against the document directory", () => {
    const decision = classifyImage("pics/a.png", "/home/me/docs", "ask");
    expect(decision).toEqual({ kind: "local", path: "/home/me/docs/pics/a.png" });
  });

  it("allows data images of known raster types", () => {
    expect(classifyImage("data:image/png;base64,AA==", null, "block").kind).toBe("data");
    expect(classifyImage("data:text/html,<b>x</b>", null, "allow").kind).toBe("blocked");
  });

  it("applies the remote image policy", () => {
    expect(classifyImage("https://example.com/a.png", null, "ask")).toEqual({
      kind: "remote",
      url: "https://example.com/a.png",
      policy: "ask",
    });
    expect(classifyImage("https://example.com/a.png", null, "allow").kind).toBe("remote");
    expect(classifyImage("https://example.com/a.png", null, "block").kind).toBe("blocked");
  });

  it("blocks insecure and dangerous schemes", () => {
    expect(classifyImage("http://example.com/a.png", null, "allow").kind).toBe("blocked");
    expect(classifyImage("javascript:alert(1)", null, "allow").kind).toBe("blocked");
    expect(classifyImage("//example.com/a.png", null, "allow").kind).toBe("blocked");
  });

  it("requires a document directory for local images", () => {
    expect(classifyImage("a.png", null, "ask").kind).toBe("blocked");
  });

  it("encodes local paths for the mdview protocol", () => {
    expect(localImageUrl("/a b/c.png")).toBe("mdview://localhost/?p=%2Fa%20b%2Fc.png");
  });
});

describe("link allowlist", () => {
  it("allows anchors, relative links and safe external schemes", () => {
    for (const href of [
      "#section",
      "other.md",
      "../up.md",
      "https://example.com",
      "mailto:a@b.c",
      "tel:+123",
      "file:///tmp/a.md",
    ]) {
      expect(isSafeLinkHref(href)).toBe(true);
    }
  });

  it("blocks javascript, data, protocol-relative and unknown schemes", () => {
    for (const href of [
      "javascript:alert(1)",
      "data:text/html,x",
      "//example.com/x",
      "vbscript:msgbox(1)",
      "blob:https://x/y",
    ]) {
      expect(isSafeLinkHref(href)).toBe(false);
    }
  });
});
