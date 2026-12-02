use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Config {
    pub ui: UiConfig,
    pub security: SecurityConfig,
    pub markdown: MarkdownConfig,
    pub keys: BTreeMap<String, Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct UiConfig {
    pub theme: String,
    pub font_family: String,
    pub font_size: f32,
    pub line_height: f32,
    pub max_width: u32,
    pub mono_font: String,
    pub mono_size: f32,
    pub zoom: f32,
    pub statusline: bool,
    /// Reuse the first window instead of opening a new one (single-instance).
    pub single_instance_reuse: bool,
    /// Watch the document for changes. Defaults to true for local files.
    pub watch: bool,
}

impl Default for UiConfig {
    fn default() -> Self {
        Self {
            theme: "auto".into(),
            font_family: "Inter".into(),
            font_size: 16.0,
            line_height: 1.6,
            max_width: 900,
            mono_font: "JetBrainsMono Nerd Font".into(),
            mono_size: 14.0,
            zoom: 1.0,
            statusline: true,
            single_instance_reuse: false,
            watch: true,
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RemoteImages {
    #[default]
    Ask,
    Allow,
    Block,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FrontmatterMode {
    #[default]
    Hide,
    Table,
    Code,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct SecurityConfig {
    /// Render raw HTML through a DOMPurify allowlist. Off by default.
    pub allow_html: bool,
    pub remote_images: RemoteImages,
    pub max_document_bytes: u64,
    pub max_image_bytes: u64,
    pub max_diagrams: usize,
    pub max_diagram_bytes: usize,
    pub diagram_timeout_ms: u64,
    /// Extra directories that local links and images may access.
    pub allowed_roots: Vec<String>,
}

impl Default for SecurityConfig {
    fn default() -> Self {
        Self {
            allow_html: false,
            remote_images: RemoteImages::Ask,
            max_document_bytes: 10 * 1024 * 1024,
            max_image_bytes: 20 * 1024 * 1024,
            max_diagrams: 50,
            max_diagram_bytes: 100 * 1024,
            diagram_timeout_ms: 5000,
            allowed_roots: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct MarkdownConfig {
    pub math: bool,
    pub mermaid: bool,
    pub graphviz: bool,
    pub frontmatter: FrontmatterMode,
}

impl Default for MarkdownConfig {
    fn default() -> Self {
        Self {
            math: true,
            mermaid: true,
            graphviz: true,
            frontmatter: FrontmatterMode::Hide,
        }
    }
}

impl Config {
    pub fn clamp(&mut self) {
        self.ui.font_size = self.ui.font_size.clamp(8.0, 48.0);
        self.ui.mono_size = self.ui.mono_size.clamp(8.0, 48.0);
        self.ui.line_height = self.ui.line_height.clamp(1.0, 3.0);
        self.ui.max_width = self.ui.max_width.clamp(320, 2400);
        self.ui.zoom = self.ui.zoom.clamp(0.5, 4.0);
        self.security.max_document_bytes = self
            .security
            .max_document_bytes
            .clamp(1024, 512 * 1024 * 1024);
        self.security.max_image_bytes =
            self.security.max_image_bytes.clamp(1024, 512 * 1024 * 1024);
        self.security.max_diagrams = self.security.max_diagrams.clamp(1, 500);
        self.security.max_diagram_bytes =
            self.security.max_diagram_bytes.clamp(1024, 4 * 1024 * 1024);
        self.security.diagram_timeout_ms = self.security.diagram_timeout_ms.clamp(250, 60_000);
    }

    pub fn apply_cli(&mut self, cli: &crate::cli::Cli) {
        if let Some(theme) = &cli.theme {
            self.ui.theme = theme.clone();
        }
        if cli.safe {
            self.security.allow_html = false;
            self.security.remote_images = RemoteImages::Block;
        }
        if cli.no_mermaid {
            self.markdown.mermaid = false;
        }
        if cli.no_graphviz {
            self.markdown.graphviz = false;
        }
        if cli.no_math {
            self.markdown.math = false;
        }
        if cli.no_watch {
            self.ui.watch = false;
        } else if cli.watch {
            self.ui.watch = true;
        }
        self.clamp();
    }
}

pub fn config_dir() -> PathBuf {
    directories::BaseDirs::new()
        .map(|d| d.config_dir().join("zorgon"))
        .unwrap_or_else(|| PathBuf::from(".").join(".config/zorgon"))
}

pub fn default_config_path() -> PathBuf {
    config_dir().join("config.toml")
}

pub struct LoadedConfig {
    pub config: Config,
    pub path: PathBuf,
    pub warning: Option<String>,
}

pub fn load(cli_path: Option<&Path>) -> LoadedConfig {
    let path = cli_path
        .map(Path::to_path_buf)
        .unwrap_or_else(default_config_path);

    if !path.exists() {
        return LoadedConfig {
            config: Config::default(),
            path,
            warning: None,
        };
    }

    match std::fs::read_to_string(&path) {
        Ok(text) => match toml::from_str::<Config>(&text) {
            Ok(mut cfg) => {
                cfg.clamp();
                LoadedConfig {
                    config: cfg,
                    path,
                    warning: None,
                }
            }
            Err(err) => LoadedConfig {
                config: Config::default(),
                path: path.clone(),
                warning: Some(format!("Config error in {}: {err}", path.display())),
            },
        },
        Err(err) => LoadedConfig {
            config: Config::default(),
            path: path.clone(),
            warning: Some(format!("Could not read {}: {err}", path.display())),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cli::Cli;
    use clap::Parser;

    #[test]
    fn defaults_and_partial_toml() {
        let cfg: Config = toml::from_str("[ui]\nfont_size = 20\n").unwrap();
        assert_eq!(cfg.ui.font_size, 20.0);
        assert_eq!(cfg.ui.theme, "auto");
        assert_eq!(cfg.security.remote_images, RemoteImages::Ask);
        assert_eq!(cfg.markdown.frontmatter, FrontmatterMode::Hide);
    }

    #[test]
    fn cli_overrides_security_and_markdown() {
        let cli = Cli::try_parse_from([
            "zorgon",
            "--safe",
            "--no-mermaid",
            "--no-graphviz",
            "--no-math",
            "--theme",
            "base16-nord",
            "--no-watch",
        ])
        .unwrap();
        let mut cfg = Config::default();
        cfg.apply_cli(&cli);
        assert!(!cfg.security.allow_html);
        assert_eq!(cfg.security.remote_images, RemoteImages::Block);
        assert!(!cfg.markdown.mermaid);
        assert!(!cfg.markdown.graphviz);
        assert!(!cfg.markdown.math);
        assert!(!cfg.ui.watch);
        assert_eq!(cfg.ui.theme, "base16-nord");
    }
}
