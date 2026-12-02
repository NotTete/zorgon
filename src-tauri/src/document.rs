use serde::Serialize;
use std::fs;
use std::io::Read;
use std::path::Path;
use std::time::UNIX_EPOCH;

use crate::security;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    pub path: Option<String>,
    pub name: String,
    pub dir: Option<String>,
    pub content: String,
    pub modified: Option<u64>,
    pub size: u64,
    pub from_stdin: bool,
}

pub fn read_document(path: &Path, max_bytes: u64) -> Result<Document, String> {
    let canonical = security::canonicalize(path)?;
    let meta = fs::metadata(&canonical)
        .map_err(|e| format!("Cannot read {}: {e}", canonical.display()))?;
    if !meta.is_file() {
        return Err(format!("Not a regular file: {}", canonical.display()));
    }
    if meta.len() > max_bytes {
        return Err(format!(
            "{} is {} bytes, larger than the configured {} byte limit",
            canonical.display(),
            meta.len(),
            max_bytes
        ));
    }
    let bytes =
        fs::read(&canonical).map_err(|e| format!("Cannot read {}: {e}", canonical.display()))?;
    if bytes.len() as u64 > max_bytes {
        return Err("Document grew beyond the configured size limit".into());
    }
    let content = String::from_utf8(bytes)
        .map_err(|_| format!("{} is not valid UTF-8", canonical.display()))?;
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs());

    Ok(Document {
        path: Some(canonical.to_string_lossy().into_owned()),
        name: canonical
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| canonical.display().to_string()),
        dir: canonical.parent().map(|p| p.to_string_lossy().into_owned()),
        content,
        modified,
        size: meta.len(),
        from_stdin: false,
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentInfo {
    pub modified: Option<u64>,
    pub size: u64,
}

pub fn info(path: &Path) -> Result<DocumentInfo, String> {
    let canonical = security::canonicalize(path)?;
    let meta = fs::metadata(&canonical)
        .map_err(|e| format!("Cannot read {}: {e}", canonical.display()))?;
    if !meta.is_file() {
        return Err(format!("Not a regular file: {}", canonical.display()));
    }
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs());
    Ok(DocumentInfo {
        modified,
        size: meta.len(),
    })
}

pub fn read_stdin(max_bytes: u64) -> Result<Document, String> {
    let mut bytes = Vec::new();
    std::io::stdin()
        .lock()
        .take(max_bytes.saturating_add(1))
        .read_to_end(&mut bytes)
        .map_err(|e| format!("Could not read stdin: {e}"))?;
    if bytes.len() as u64 > max_bytes {
        return Err(format!(
            "stdin is larger than the configured {max_bytes} byte limit"
        ));
    }
    let content = String::from_utf8(bytes).map_err(|_| "stdin is not valid UTF-8".to_string())?;
    let size = content.len() as u64;
    Ok(Document {
        path: None,
        name: "stdin".into(),
        dir: None,
        content,
        modified: None,
        size,
        from_stdin: true,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::tempdir;

    #[test]
    fn reads_regular_file() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("a.md");
        fs::write(&path, "# hello").unwrap();
        let doc = read_document(&path, 1024).unwrap();
        assert_eq!(doc.content, "# hello");
        assert_eq!(doc.name, "a.md");
        assert!(!doc.from_stdin);
    }

    #[test]
    fn rejects_oversized_and_non_utf8() {
        let dir = tempdir().unwrap();
        let big = dir.path().join("big.md");
        fs::write(&big, vec![b'a'; 2048]).unwrap();
        assert!(read_document(&big, 1024).is_err());

        let bad = dir.path().join("bad.md");
        fs::write(&bad, [0xff, 0xfe]).unwrap();
        assert!(read_document(&bad, 1024).is_err());
    }
}
