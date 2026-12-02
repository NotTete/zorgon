import { describe, expect, it } from "vitest";
import {
  builtinThemes,
  findTheme,
  parseUserTheme,
  themeVariables,
} from "../src/themes";

const scheme = `scheme: "Test Scheme"
author: "Tester"
base00: "101010"
base01: "202020"
base02: "303030"
base03: "404040"
base04: "505050"
base05: "d0d0d0"
base06: "e0e0e0"
base07: "f0f0f0"
base08: "aa0000"
base09: "bb5500"
base0A: "cccc00"
base0B: "00aa00"
base0C: "00aaaa"
base0D: "0000aa"
base0E: "aa00aa"
base0F: "885500"
`;

describe("Base16 themes", () => {
  it("parses user YAML schemes and normalizes missing hashes", async () => {
    const theme = await parseUserTheme(scheme, "my-theme");
    expect(theme.name).toBe("my-theme");
    expect(theme.base00).toBe("#101010");
    expect(theme.dark).toBe(true);
  });

  it("rejects incomplete schemes", async () => {
    await expect(parseUserTheme("base00: \"101010\"", "broken")).rejects.toThrow();
  });

  it("maps semantic colors and GitHub variables", async () => {
    const theme = builtinThemes.find((t) => t.name === "base16-gruvbox-dark-hard")!;
    const vars = themeVariables(theme);
    expect(vars["--bg"]).toBe(theme.base00);
    expect(vars["--link"]).toBe(theme.base0D);
    expect(vars["--bgColor-default"]).toBe(theme.base00);
    expect(vars["--fgColor-default"]).toBe(theme.base05);
  });

  it("falls back to a built-in theme for unknown names", async () => {
    expect(findTheme("does-not-exist", builtinThemes).name).toBe(
      "base16-default-dark",
    );
  });
});
