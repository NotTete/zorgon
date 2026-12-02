use serde::Serialize;
use std::path::{Path, PathBuf};
use url::Url;

pub type Result<T> = std::result::Result<T, String>;

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum LinkKind {
    Anchor,
    Document,
    File,
    Directory,
    External,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkResolution {
    pub kind: LinkKind,
    pub path: Option<String>,
    pub hash: String,
    pub href: String,
}

pub fn canonicalize(path: &Path) -> Result<PathBuf> {
    path.canonicalize()
        .map_err(|e| format!("{}: {e}", path.display()))
}

pub fn canonical_roots(open_dirs: impl IntoIterator<Item = PathBuf>) -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = open_dirs
        .into_iter()
        .filter_map(|p| p.canonicalize().ok())
        .collect();
    roots.sort();
    roots.dedup();
    roots
}

pub fn is_within(path: &Path, roots: &[PathBuf]) -> bool {
    roots.iter().any(|root| path.starts_with(root))
}

/// Resolve an existing path and ensure it lives inside one of the allowed roots.
pub fn validate_in_roots(path: &Path, roots: &[PathBuf]) -> Result<PathBuf> {
    let canonical = canonicalize(path)?;
    if is_within(&canonical, roots) {
        Ok(canonical)
    } else {
        Err(format!(
            "Access outside the document directory is blocked: {}",
            canonical.display()
        ))
    }
}

pub fn is_markdown_path(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .as_deref(),
        Some("md" | "markdown" | "mdown" | "mkdn" | "mkd")
    )
}

pub fn external_url_allowed(href: &str) -> bool {
    match Url::parse(href) {
        Ok(url) => match url.scheme() {
            "http" | "https" => url.host_str().is_some(),
            "mailto" | "tel" => true,
            _ => false,
        },
        Err(_) => false,
    }
}

/// Resolve a link from a Markdown document. Relative links are constrained to
/// the open document roots; external links are allowlisted by scheme.
pub fn resolve_link(base_file: &Path, href: &str, roots: &[PathBuf]) -> Result<LinkResolution> {
    let href = href.trim();
    if href.is_empty() || href.starts_with('#') {
        return Ok(LinkResolution {
            kind: LinkKind::Anchor,
            path: None,
            hash: href.trim_start_matches('#').to_string(),
            href: href.to_string(),
        });
    }

    if href.starts_with("//") {
        return Err("Protocol-relative links are blocked".into());
    }

    if let Ok(url) = Url::parse(href) {
        match url.scheme() {
            "http" | "https" | "mailto" | "tel" => {
                if !external_url_allowed(href) {
                    return Err("Unsafe or invalid external URL".into());
                }
                return Ok(LinkResolution {
                    kind: LinkKind::External,
                    path: None,
                    hash: url.fragment().unwrap_or("").to_string(),
                    href: href.to_string(),
                });
            }
            "file" => {
                if url
                    .host_str()
                    .is_some_and(|h| !h.is_empty() && h != "localhost")
                {
                    return Err("Remote file URLs are blocked".into());
                }
                let path = url
                    .to_file_path()
                    .map_err(|_| "Invalid file URL".to_string())?;
                return local_resolution(path, url.fragment().unwrap_or(""), href, roots);
            }
            scheme => {
                return Err(format!("Blocked URL scheme: {scheme}:"));
            }
        }
    }

    let base_url = Url::from_file_path(base_file)
        .map_err(|_| "Cannot resolve links without a document path".to_string())?;
    let joined = base_url
        .join(href)
        .map_err(|e| format!("Invalid link: {e}"))?;
    if joined.scheme() != "file" {
        if external_url_allowed(joined.as_str()) {
            return Ok(LinkResolution {
                kind: LinkKind::External,
                path: None,
                hash: joined.fragment().unwrap_or("").to_string(),
                href: joined.to_string(),
            });
        }
        return Err(format!("Blocked URL scheme: {}", joined.scheme()));
    }
    if joined
        .host_str()
        .is_some_and(|h| !h.is_empty() && h != "localhost")
    {
        return Err("Remote file URLs are blocked".into());
    }
    let path = joined
        .to_file_path()
        .map_err(|_| "Invalid local link".to_string())?;
    local_resolution(path, joined.fragment().unwrap_or(""), href, roots)
}

fn local_resolution(
    path: PathBuf,
    hash: &str,
    href: &str,
    roots: &[PathBuf],
) -> Result<LinkResolution> {
    let canonical = validate_in_roots(&path, roots)?;
    let metadata = std::fs::metadata(&canonical)
        .map_err(|e| format!("Cannot access {}: {e}", canonical.display()))?;
    let kind = if metadata.is_dir() {
        LinkKind::Directory
    } else if is_markdown_path(&canonical) {
        LinkKind::Document
    } else {
        LinkKind::File
    };
    Ok(LinkResolution {
        kind,
        path: Some(canonical.to_string_lossy().into_owned()),
        hash: hash.to_string(),
        href: href.to_string(),
    })
}

pub fn validate_image_path(path: &Path, roots: &[PathBuf], max_bytes: u64) -> Result<PathBuf> {
    let canonical = validate_in_roots(path, roots)?;
    let meta = std::fs::metadata(&canonical)
        .map_err(|e| format!("Cannot read image {}: {e}", canonical.display()))?;
    if !meta.is_file() {
        return Err(format!("Not a file: {}", canonical.display()));
    }
    if meta.len() > max_bytes {
        return Err(format!(
            "Image is larger than the configured {} byte limit",
            max_bytes
        ));
    }
    Ok(canonical)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::tempdir;

    #[test]
    fn blocks_traversal_and_symlink_escape() {
        let root = tempdir().unwrap();
        let outside = tempdir().unwrap();
        let doc = root.path().join("doc.md");
        fs::write(&doc, "# hi").unwrap();
        fs::write(outside.path().join("secret.png"), b"nope").unwrap();
        fs::write(root.path().join("ok.png"), b"ok").unwrap();

        let roots = vec![root.path().canonicalize().unwrap()];
        assert!(validate_image_path(&root.path().join("ok.png"), &roots, 1024).is_ok());
        assert!(validate_image_path(&root.path().join("../secret.png"), &roots, 1024).is_err());

        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(
                outside.path().join("secret.png"),
                root.path().join("link.png"),
            )
            .unwrap();
            assert!(validate_image_path(&root.path().join("link.png"), &roots, 1024).is_err());
        }
    }

    #[test]
    fn resolves_relative_markdown_and_anchors() {
        let root = tempdir().unwrap();
        fs::write(root.path().join("a.md"), "# a").unwrap();
        fs::write(root.path().join("b.md"), "# b").unwrap();
        let roots = vec![root.path().canonicalize().unwrap()];
        let base = root.path().join("a.md");

        let res = resolve_link(&base, "b.md#section", &roots).unwrap();
        assert!(matches!(res.kind, LinkKind::Document));
        assert_eq!(res.hash, "section");

        let res = resolve_link(&base, "#local", &roots).unwrap();
        assert!(matches!(res.kind, LinkKind::Anchor));
        assert_eq!(res.hash, "local");

        let res = resolve_link(&base, "https://example.com/x", &roots).unwrap();
        assert!(matches!(res.kind, LinkKind::External));
    }

    #[test]
    fn blocks_dangerous_schemes() {
        let root = tempdir().unwrap();
        let roots = vec![root.path().canonicalize().unwrap()];
        let base = root.path().join("a.md");
        fs::write(&base, "# a").unwrap();
        assert!(resolve_link(&base, "javascript:alert(1)", &roots).is_err());
        assert!(resolve_link(&base, "data:text/html,hi", &roots).is_err());
        assert!(resolve_link(&base, "file:///etc/passwd", &roots).is_err());
        assert!(resolve_link(&base, "../../etc/passwd", &roots).is_err());
    }

    #[test]
    fn accepts_only_safe_external_schemes() {
        assert!(external_url_allowed("https://example.com"));
        assert!(external_url_allowed("mailto:a@b.c"));
        assert!(!external_url_allowed("javascript:alert(1)"));
        assert!(!external_url_allowed("data:text/html,x"));
        assert!(!external_url_allowed("file:///etc/passwd"));
    }
}
