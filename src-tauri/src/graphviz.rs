use serde::Deserialize;
use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::time::Duration;
use wait_timeout::ChildExt;

const MAX_OUTPUT_BYTES: u64 = 4 * 1024 * 1024;

#[derive(Debug, Clone, Deserialize)]
pub struct GraphvizTheme {
    pub bg: String,
    pub surface: String,
    pub fg: String,
    pub node: String,
    pub edge: String,
}

fn valid_color(value: &str) -> bool {
    if value == "transparent" {
        return true;
    }
    let Some(hex) = value.strip_prefix('#') else {
        return false;
    };
    matches!(hex.len(), 3 | 4 | 6 | 8) && hex.chars().all(|c| c.is_ascii_hexdigit())
}

fn source_is_safe(source: &str) -> Result<(), String> {
    let lower = source.to_ascii_lowercase();
    for needle in [
        "image=",
        "image =",
        "shapefile=",
        "shapefile =",
        "href=",
        "href =",
        "url=",
        "url =",
        "<img",
        "<script",
        "<iframe",
        "<object",
        "<embed",
        "<link",
    ] {
        if lower.contains(needle) {
            return Err(format!(
                "Graphviz source uses a blocked attribute or element ({needle})"
            ));
        }
    }
    Ok(())
}

fn read_limited<R: Read>(mut reader: R, limit: u64) -> std::io::Result<Vec<u8>> {
    let mut out = Vec::new();
    reader.by_ref().take(limit).read_to_end(&mut out)?;
    Ok(out)
}

/// Render Graphviz source to SVG using the native `dot` binary.
pub fn render(
    source: &str,
    theme: &GraphvizTheme,
    max_input_bytes: usize,
    timeout_ms: u64,
) -> Result<String, String> {
    if source.len() > max_input_bytes {
        return Err(format!(
            "Diagram source is larger than the configured {max_input_bytes} byte limit"
        ));
    }
    source_is_safe(source)?;

    for color in [
        &theme.bg,
        &theme.surface,
        &theme.fg,
        &theme.node,
        &theme.edge,
    ] {
        if !valid_color(color) {
            return Err(format!("Invalid theme color: {color}"));
        }
    }

    let mut cmd = Command::new("dot");
    cmd.arg("-Tsvg")
        .args(["-Gbgcolor=transparent"])
        .args([format!("-Gfontcolor={}", theme.fg)])
        .args([format!("-Gcolor={}", theme.edge)])
        .args(["-Gfontname=Sans"])
        .args([format!("-Ncolor={}", theme.node)])
        .args([format!("-Nfontcolor={}", theme.fg)])
        .args(["-Nfontname=Sans"])
        .args(["-Nstyle=filled"])
        .args([format!("-Nfillcolor={}", theme.surface)])
        .args([format!("-Ecolor={}", theme.edge)])
        .args([format!("-Efontcolor={}", theme.fg)])
        .args(["-Efontname=Sans"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env_remove("GV_FILE_PATH");

    let mut child = cmd.spawn().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            "Graphviz is not installed (dot not found)".to_string()
        } else {
            format!("Could not start dot: {e}")
        }
    })?;

    let stdout = child.stdout.take().expect("piped stdout");
    let stderr = child.stderr.take().expect("piped stderr");
    let stdout_thread = std::thread::spawn(move || read_limited(stdout, MAX_OUTPUT_BYTES + 1));
    let stderr_thread = std::thread::spawn(move || read_limited(stderr, 16 * 1024));

    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(source.as_bytes())
            .map_err(|e| format!("Could not send source to dot: {e}"))?;
    }

    let status = match child
        .wait_timeout(Duration::from_millis(timeout_ms))
        .map_err(|e| format!("Could not wait for dot: {e}"))?
    {
        Some(status) => status,
        None => {
            let _ = child.kill();
            let _ = child.wait();
            let _ = stdout_thread.join();
            let _ = stderr_thread.join();
            return Err(format!(
                "Graphviz rendering timed out after {timeout_ms} ms"
            ));
        }
    };

    let out = stdout_thread
        .join()
        .map_err(|_| "Graphviz output thread panicked".to_string())?
        .map_err(|e| format!("Could not read dot output: {e}"))?;
    let err = stderr_thread
        .join()
        .map_err(|_| "Graphviz error thread panicked".to_string())?
        .map_err(|e| format!("Could not read dot errors: {e}"))?;

    if out.len() as u64 > MAX_OUTPUT_BYTES {
        return Err(format!(
            "Graphviz output exceeded the {MAX_OUTPUT_BYTES} byte limit"
        ));
    }
    if !status.success() {
        let message = String::from_utf8_lossy(&err);
        return Err(format!(
            "Graphviz failed: {}",
            message.trim().chars().take(2000).collect::<String>()
        ));
    }
    let svg = String::from_utf8(out).map_err(|_| "Graphviz returned invalid UTF-8".to_string())?;
    if !svg.contains("<svg") {
        return Err("Graphviz did not return an SVG document".into());
    }
    Ok(svg)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn theme() -> GraphvizTheme {
        GraphvizTheme {
            bg: "#181818".into(),
            surface: "#282828".into(),
            fg: "#d8d8d8".into(),
            node: "#7cafc2".into(),
            edge: "#585858".into(),
        }
    }

    fn dot_available() -> bool {
        Command::new("dot")
            .arg("-V")
            .output()
            .map(|o| o.status.success())
            .unwrap_or(false)
    }

    #[test]
    fn renders_simple_graph() {
        if !dot_available() {
            return;
        }
        let svg = render("digraph { a -> b [label=\"x\"] }", &theme(), 100_000, 5000).unwrap();
        assert!(svg.contains("<svg"));
    }

    #[test]
    fn rejects_unsafe_attributes() {
        assert!(source_is_safe("digraph { a [image=\"../../etc/passwd\"] }").is_err());
        assert!(source_is_safe("digraph { a [label=<img src=\"x\">] }").is_err());
        assert!(source_is_safe("digraph { a [href=\"javascript:alert(1)\"] }").is_err());
        assert!(source_is_safe("digraph { a -> b }").is_ok());
    }

    #[test]
    fn rejects_bad_colors_and_large_input() {
        assert!(!valid_color("red"));
        assert!(!valid_color("#12345"));
        assert!(valid_color("#123456"));
        let mut t = theme();
        t.bg = "url(evil)".into();
        assert!(render("digraph { a }", &t, 100_000, 5000).is_err());
        assert!(render("digraph { a }", &theme(), 4, 5000).is_err());
    }
}
