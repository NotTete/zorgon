import { describe, expect, it } from "vitest";
import {
  buildCompletions,
  parseCompletionInput,
  type PathEntry,
} from "../src/ui/completion";

const themes = ["base16-nord", "base16-gruvbox-dark-hard"];

describe("command completion", () => {
  it("completes command names and keeps the command prompt", () => {
    expect(parseCompletionInput("th")).toEqual({
      mode: "command",
      token: "th",
      start: 0,
    });

    const items = buildCompletions(parseCompletionInput("th"), themes);
    expect(items.map((item) => item.value)).toEqual(["theme "]);
    expect(items[0].label).toBe(":theme NAME");

    const pasted = parseCompletionInput(":he");
    expect(pasted.start).toBe(1);
    expect(buildCompletions(pasted, themes)[0].value).toBe("help ");
  });

  it("offers every command for an empty input", () => {
    const items = buildCompletions(parseCompletionInput(""), themes);
    expect(items.length).toBeGreaterThan(5);
    expect(items[0].kind).toBe("command");
  });

  it("resolves the argument range after extra spaces", () => {
    expect(parseCompletionInput("open   no")).toEqual({
      mode: "open",
      token: "no",
      start: 7,
    });
  });
});

describe("theme and setting completion", () => {
  it("completes themes for :theme", () => {
    const query = parseCompletionInput("theme base16-n");
    expect(query).toEqual({ mode: "theme", token: "base16-n", start: 6 });
    const items = buildCompletions(query, themes);
    expect(items.map((item) => item.value)).toEqual(["base16-nord"]);
  });

  it("completes setting names and values", () => {
    const names = buildCompletions(parseCompletionInput("set rem"), themes);
    expect(names.map((item) => item.value)).toEqual(["remote_images="]);

    const values = buildCompletions(
      parseCompletionInput("set remote_images="),
      themes,
    );
    expect(values.map((item) => item.value)).toEqual(["ask", "allow", "block"]);

    const themeValues = buildCompletions(
      parseCompletionInput("set theme=gruv"),
      themes,
    );
    expect(themeValues.map((item) => item.value)).toEqual([
      "base16-gruvbox-dark-hard",
    ]);
  });

  it("positions the value replacement after the equals sign", () => {
    expect(parseCompletionInput("set theme=  base")).toEqual({
      mode: "value",
      token: "base",
      start: 12,
      setting: "theme",
    });
  });
});

describe("file completion", () => {
  it("maps backend path entries to suggestions", () => {
    const paths: PathEntry[] = [
      {
        name: "docs",
        replacement: "docs/",
        directory: true,
      },
      {
        name: "README.md",
        replacement: "README.md",
        directory: false,
      },
    ];
    const items = buildCompletions(parseCompletionInput("open do"), themes, paths);
    expect(items).toEqual([
      {
        value: "docs/",
        label: "docs/",
        detail: "Directory",
        kind: "directory",
      },
      {
        value: "README.md",
        label: "README.md",
        detail: "File",
        kind: "file",
      },
    ]);
  });

  it("does not suggest anything for commands without completion", () => {
    expect(buildCompletions(parseCompletionInput("zoom 1"), themes)).toEqual([]);
  });
});
