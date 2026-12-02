export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function escapeAttr(value: string): string {
  return escapeHtml(value).replaceAll("`", "&#96;");
}

export function hashString(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function randomMarker(): string {
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Normalize a POSIX path without touching the filesystem. */
export function normalizePosixPath(path: string): string {
  const absolute = path.startsWith("/");
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (parts.length > 0) parts.pop();
      continue;
    }
    parts.push(part);
  }
  return `${absolute ? "/" : ""}${parts.join("/")}`;
}

export function joinPosixPath(baseDir: string, relative: string): string {
  if (!baseDir) return normalizePosixPath(relative);
  return normalizePosixPath(`${baseDir.replace(/\/$/, "")}/${relative}`);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

const CSS_IDENTIFIER = /^-?[A-Za-z_][A-Za-z0-9_-]*$/;

function quoteCssString(value: string): string {
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

/**
 * Serialize a configured font family for the CSS `font-family` property.
 *
 * Unquoted CSS family names must be a sequence of identifiers. Names such as
 * "Source Serif 4" contain a numeric token (`4`), which makes the declaration
 * invalid; browsers then ignore it and fall back to the default font. Quote
 * anything that is not a plain identifier sequence, while leaving generic
 * families (`system-ui`, `sans-serif`, ...) and already-quoted names alone.
 */
export function cssFontFamily(family: string): string {
  const value = family.trim();
  if (!value) return "";
  if (/^(['"]).*\1$/.test(value)) return value;

  return value
    .split(",")
    .map((part) => {
      const name = part.trim();
      if (!name) return "";
      if (/^(['"]).*\1$/.test(name)) return name;
      const identifiers = name.split(/\s+/);
      if (identifiers.every((token) => CSS_IDENTIFIER.test(token))) return name;
      return quoteCssString(name);
    })
    .filter(Boolean)
    .join(", ");
}

export function fontStack(primary: string, fallback: string): string {
  const family = cssFontFamily(primary);
  return family ? `${family}, ${fallback}` : fallback;
}
