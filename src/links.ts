import type { RemoteImagesPolicy } from "./types";
import { joinPosixPath } from "./util";

export type ImageDecision =
  | { kind: "local"; path: string }
  | { kind: "data"; url: string }
  | { kind: "remote"; url: string; policy: "allow" | "ask" }
  | { kind: "blocked"; reason: string };

export function localImageUrl(absolutePath: string): string {
  return `mdview://localhost/?p=${encodeURIComponent(absolutePath)}`;
}

export function isSafeLinkHref(href: string): boolean {
  const value = href.trim();
  if (!value) return false;
  if (value.startsWith("#")) return true;
  if (value.startsWith("//")) return false;
  let url: URL;
  try {
    url = new URL(value, "file:///");
  } catch {
    return false;
  }
  if (!url.protocol) return true;
  return ["http:", "https:", "mailto:", "tel:", "file:"].includes(url.protocol);
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function classifyImage(
  src: string,
  docDir: string | null,
  policy: RemoteImagesPolicy,
): ImageDecision {
  const value = src.trim();
  if (!value) return { kind: "blocked", reason: "Empty image source" };

  if (value.startsWith("data:")) {
    if (/^data:image\/(?:png|jpeg|jpg|gif|webp|avif|bmp|svg\+xml);/i.test(value)) {
      return { kind: "data", url: value };
    }
    return { kind: "blocked", reason: "Unsupported data URL" };
  }

  if (value.startsWith("//")) {
    return { kind: "blocked", reason: "Protocol-relative images are blocked" };
  }

  let url: URL | null = null;
  try {
    url = new URL(value);
  } catch {
    url = null;
  }

  if (url) {
    if (url.protocol === "https:") {
      if (policy === "block") {
        return { kind: "blocked", reason: "Remote images are blocked" };
      }
      return { kind: "remote", url: value, policy };
    }
    if (url.protocol === "http:") {
      return { kind: "blocked", reason: "Insecure HTTP images are blocked" };
    }
    if (url.protocol === "file:") {
      if (!docDir) {
        return { kind: "blocked", reason: "No document directory" };
      }
      try {
        return { kind: "local", path: decodeURIComponent(url.pathname) };
      } catch {
        return { kind: "blocked", reason: "Invalid file URL" };
      }
    }
    return { kind: "blocked", reason: `Blocked image scheme: ${url.protocol}` };
  }

  if (!docDir) {
    return { kind: "blocked", reason: "Local images need a document path" };
  }
  const pathPart = value.split(/[?#]/, 1)[0] ?? value;
  const decoded = safeDecode(pathPart);
  const absolute = decoded.startsWith("/")
    ? decoded
    : joinPosixPath(docDir, decoded);
  return { kind: "local", path: absolute };
}
