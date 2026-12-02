import { describe, expect, it } from "vitest";
import {
  buildCompletions,
  fuzzyScore,
  isCompletionComplete,
  parseCompletionInput,
  type PathEntry,
} from "../src/ui/completion";

const themes = ["base16-nord", "base16-gruvbox-dark-hard"];

describe("fuzzy matching", () => {
  it("matches subsequences and rejects missing characters", () => {
    expect(fuzzyScore("rme", "README.md")).not.toBeNull();
    expect(fuzzyScore("gruv", "base16-gruvbox-dark-hard")).not.toBeNull();
    expect(fuzzyScore("xyz", "README.md")).toBeNull();
  });
});

describe("command completion", () => {
  it("fuzzy finds commands and keeps the command prompt", () => {
    const items = buildCompletions(parseCompletionInput("hlp"), themes);
    expect(items[0]).toMatchObject({
      value: "help ",
      label: ":help",
      kind: "command",
    });

    const pasted = parseCompletionInput(":thm");
    expect(pasted.start).toBe(1);
    expect(buildCompletions(pasted, themes)[0].value).toBe("theme ");
  });

  it("shows at most three suggestions for an empty input", () => {
    const items = buildCompletions(parseCompletionInput(""), themes);
    expect(items.length).toBe(3);
    expect(items.map((item) => item.label)).toEqual([
      ":open",
      ":theme",
      ":set",
    ]);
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
  it("fuzzy finds themes for :theme", () => {
    const items = buildCompletions(
      parseCompletionInput("theme gruv"),
      themes,
    );
    expect(items[0]).toMatchObject({
      value: "base16-gruvbox-dark-hard",
      label: "base16-gruvbox-dark-hard",
      kind: "theme",
    });
  });

  it("shows command arguments as separate placeholders", () => {
    const items = buildCompletions(parseCompletionInput("zoo"), themes);
    expect(items[0]).toMatchObject({
      label: ":zoom",
      argument: "percent",
      detail: "Set zoom percentage",
    });
    expect(items[0].label).not.toContain("percent");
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
  const paths: PathEntry[] = [
    { name: "docs", replacement: "docs/", directory: true },
    { name: "README.md", replacement: "README.md", directory: false },
    { name: "notes.md", replacement: "notes.md", directory: false },
    { name: "renderer.md", replacement: "renderer.md", directory: false },
  ];

  it("fuzzy finds files and limits the list", () => {
    const items = buildCompletions(
      parseCompletionInput("open rme"),
      themes,
      paths,
    );
    expect(items[0]).toMatchObject({
      value: "README.md",
      label: "README.md",
      detail: "File",
      kind: "file",
    });

    const empty = buildCompletions(parseCompletionInput("open "), themes, paths);
    expect(empty.length).toBe(3);
  });

  it("marks directories", () => {
    const items = buildCompletions(
      parseCompletionInput("open do"),
      themes,
      paths,
    );
    expect(items[0]).toMatchObject({
      value: "docs/",
      label: "docs/",
      detail: "Directory",
      kind: "directory",
    });
  });

  it("does not suggest anything for commands without completion", () => {
    expect(buildCompletions(parseCompletionInput("zoom 1"), themes)).toEqual([]);
  });
});

describe("completeness", () => {
  it("accepts complete commands, themes and file names", () => {
    expect(
      isCompletionComplete(parseCompletionInput("help"), themes),
    ).toBe(true);
    expect(
      isCompletionComplete(parseCompletionInput("theme "), themes),
    ).toBe(true);
    expect(
      isCompletionComplete(parseCompletionInput("theme base16-nord"), themes),
    ).toBe(true);
    expect(
      isCompletionComplete(parseCompletionInput("open README.md"), themes, [
        { name: "README.md", replacement: "README.md", directory: false },
      ]),
    ).toBe(true);
  });

  it("requires confirmation for partial commands and arguments", () => {
    expect(isCompletionComplete(parseCompletionInput("hlp"), themes)).toBe(
      false,
    );
    expect(
      isCompletionComplete(parseCompletionInput("theme gruv"), themes),
    ).toBe(false);
    expect(isCompletionComplete(parseCompletionInput("set rem"), themes)).toBe(
      false,
    );
    expect(
      isCompletionComplete(parseCompletionInput("set statusline="), themes),
    ).toBe(false);
    expect(
      isCompletionComplete(
        parseCompletionInput("open READM"),
        themes,
        [{ name: "README.md", replacement: "README.md", directory: false }],
      ),
    ).toBe(false);
  });
});
