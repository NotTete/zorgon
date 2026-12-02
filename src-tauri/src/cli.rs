use clap::Parser;
use std::path::PathBuf;

/// A fast, minimal, read-only Markdown viewer.
#[derive(Parser, Debug, Clone)]
#[command(
    name = "mdview",
    version,
    about = "A fast, minimal, read-only Markdown viewer",
    disable_help_subcommand = true
)]
pub struct Cli {
    /// Markdown file to open, or "-" to read from stdin.
    #[arg(value_name = "FILE", allow_hyphen_values = true)]
    pub file: Option<String>,

    /// Reload automatically when the file changes (default for local files).
    #[arg(long)]
    pub watch: bool,

    /// Disable automatic reload.
    #[arg(long, conflicts_with = "watch")]
    pub no_watch: bool,

    /// Base16 theme name (built-in or a user theme file stem).
    #[arg(long, value_name = "THEME")]
    pub theme: Option<String>,

    /// Disable raw HTML, remote images, and other opt-in features.
    #[arg(long)]
    pub safe: bool,

    /// Do not render Mermaid diagrams.
    #[arg(long)]
    pub no_mermaid: bool,

    /// Do not render Graphviz diagrams.
    #[arg(long)]
    pub no_graphviz: bool,

    /// Do not render math.
    #[arg(long)]
    pub no_math: bool,

    /// Force opening a new window (the default when mdview is already running).
    #[arg(long)]
    pub new_window: bool,

    /// Path to a TOML configuration file.
    #[arg(long, value_name = "PATH")]
    pub config: Option<PathBuf>,
}

impl Cli {
    pub fn file_path(&self) -> Option<PathBuf> {
        match self.file.as_deref() {
            Some("-") | None => None,
            Some(p) => Some(PathBuf::from(p)),
        }
    }

    pub fn reads_stdin(&self) -> bool {
        self.file.as_deref() == Some("-")
    }
}
