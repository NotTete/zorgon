mod cli;
mod config;
mod document;
mod graphviz;
mod protocol;
mod security;
mod watcher;

use clap::Parser;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

use cli::Cli;
use config::Config;
use document::Document;
use graphviz::GraphvizTheme;
use security::LinkResolution;
use tauri::{
    AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window,
};
use tauri_plugin_opener::OpenerExt;
use watcher::WatcherRegistry;

const MAX_THEME_BYTES: u64 = 256 * 1024;
const MAX_USER_THEMES: usize = 100;
const MAX_PATH_COMPLETIONS: usize = 256;
const MAX_PATH_SCAN: usize = 4096;
const MAX_COMPLETION_TOKEN: usize = 4096;
const MAX_COMMAND_HISTORY: usize = 1000;
const MAX_COMMAND_LENGTH: usize = 4096;

#[derive(Debug, Clone, Default)]
struct Initial {
    document: Option<Document>,
    error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
struct ThemeFile {
    name: String,
    content: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Bootstrap {
    config: Config,
    document: Option<Document>,
    error: Option<String>,
    warning: Option<String>,
    config_path: String,
    user_themes: Vec<ThemeFile>,
    diagram_url: String,
    version: String,
}

pub struct AppState {
    pub config: Config,
    config_path: PathBuf,
    initial: Mutex<Initial>,
    pending: Mutex<HashMap<String, Initial>>,
    open_dirs: Mutex<HashSet<PathBuf>>,
    pub watchers: WatcherRegistry,
    startup_warning: Option<String>,
    user_themes: Vec<ThemeFile>,
    window_seq: AtomicUsize,
}

impl AppState {
    fn new(
        config: Config,
        config_path: PathBuf,
        initial: Initial,
        startup_warning: Option<String>,
    ) -> Self {
        let mut open_dirs = HashSet::new();
        if let Some(dir) = initial.document.as_ref().and_then(|d| d.dir.as_ref()) {
            if let Ok(canonical) = PathBuf::from(dir).canonicalize() {
                open_dirs.insert(canonical);
            }
        }
        let user_themes = load_user_themes(&theme_dir(&config_path));
        Self {
            config,
            config_path,
            initial: Mutex::new(initial),
            pending: Mutex::new(HashMap::new()),
            open_dirs: Mutex::new(open_dirs),
            watchers: WatcherRegistry::default(),
            startup_warning,
            user_themes,
            window_seq: AtomicUsize::new(1),
        }
    }

    pub fn add_document(&self, doc: &Document) {
        if let Some(dir) = doc.dir.as_ref() {
            if let Ok(canonical) = PathBuf::from(dir).canonicalize() {
                if let Ok(mut dirs) = self.open_dirs.lock() {
                    dirs.insert(canonical);
                }
            }
        }
    }

    pub fn local_roots(&self) -> Vec<PathBuf> {
        let dirs = self
            .open_dirs
            .lock()
            .map(|d| d.iter().cloned().collect::<Vec<_>>())
            .unwrap_or_default();
        let extra = self
            .config
            .security
            .allowed_roots
            .iter()
            .filter_map(|p| PathBuf::from(p).canonicalize().ok())
            .collect::<Vec<_>>();
        security::canonical_roots(dirs.into_iter().chain(extra))
    }

    fn next_window_label(&self) -> String {
        format!("doc-{}", self.window_seq.fetch_add(1, Ordering::Relaxed))
    }
}

fn theme_dir(config_path: &Path) -> PathBuf {
    config_path
        .parent()
        .map(|p| p.join("themes"))
        .unwrap_or_else(|| config::config_dir().join("themes"))
}

fn load_user_themes(dir: &Path) -> Vec<ThemeFile> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut themes = Vec::new();
    for entry in entries.flatten().take(MAX_USER_THEMES) {
        let path = entry.path();
        let extension = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase());
        if !matches!(extension.as_deref(), Some("yaml" | "yml")) {
            continue;
        }
        let meta = match entry.metadata() {
            Ok(meta) if meta.is_file() && meta.len() <= MAX_THEME_BYTES => meta,
            _ => continue,
        };
        let _ = meta;
        if let Ok(content) = std::fs::read_to_string(&path) {
            themes.push(ThemeFile {
                name: path
                    .file_stem()
                    .map(|s| s.to_string_lossy().into_owned())
                    .unwrap_or_else(|| "theme".into()),
                content,
            });
        }
    }
    themes.sort_by(|a, b| a.name.cmp(&b.name));
    themes
}

fn resolve_cli_path(path: Option<PathBuf>, cwd: &Path) -> Option<PathBuf> {
    path.map(|p| if p.is_absolute() { p } else { cwd.join(p) })
}

fn window_title(initial: &Initial) -> String {
    initial
        .document
        .as_ref()
        .map(|d| format!("{} — Zorgon", d.name))
        .unwrap_or_else(|| "Zorgon".to_string())
}

fn start_watcher(app: &AppHandle, state: &AppState, label: &str, doc: &Document) {
    if !state.config.ui.watch {
        return;
    }
    if let Some(path) = doc.path.as_ref() {
        if let Err(err) = state
            .watchers
            .watch(app.clone(), label.to_string(), Path::new(path))
        {
            eprintln!("zorgon: {err}");
        }
    }
}

fn build_window(app: &AppHandle, label: &str, initial: &Initial) -> Result<WebviewWindow, String> {
    WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .title(window_title(initial))
        .inner_size(1100.0, 800.0)
        .min_inner_size(480.0, 320.0)
        .build()
        .map_err(|e| format!("Could not create window: {e}"))
}

fn create_document_window(
    app: &AppHandle,
    state: &AppState,
    path: Option<&Path>,
) -> Result<String, String> {
    let label = state.next_window_label();
    let initial = match path {
        Some(path) => match document::read_document(path, state.config.security.max_document_bytes)
        {
            Ok(doc) => {
                state.add_document(&doc);
                Initial {
                    document: Some(doc),
                    error: None,
                }
            }
            Err(err) => Initial {
                document: None,
                error: Some(err),
            },
        },
        None => Initial::default(),
    };
    if let Ok(mut pending) = state.pending.lock() {
        pending.insert(label.clone(), initial.clone());
    }
    if let Err(err) = build_window(app, &label, &initial) {
        if let Ok(mut pending) = state.pending.lock() {
            pending.remove(&label);
        }
        return Err(err);
    }
    if let Some(doc) = initial.document.as_ref() {
        start_watcher(app, state, &label, doc);
    }
    Ok(label)
}

fn focus_main(app: &AppHandle) -> bool {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        true
    } else {
        false
    }
}

fn emit_error(app: &AppHandle, message: impl Into<String>) {
    let _ = app.emit_to("main", "app-error", message.into());
}

#[tauri::command]
fn bootstrap(window: Window, state: State<'_, AppState>) -> Bootstrap {
    let label = window.label().to_string();
    let initial = if label == "main" {
        state.initial.lock().map(|i| i.clone()).unwrap_or_default()
    } else {
        state
            .pending
            .lock()
            .ok()
            .and_then(|mut pending| pending.remove(&label))
            .unwrap_or_default()
    };

    Bootstrap {
        config: state.config.clone(),
        document: initial.document,
        error: initial.error,
        warning: state.startup_warning.clone(),
        config_path: state.config_path.to_string_lossy().into_owned(),
        user_themes: state.user_themes.clone(),
        diagram_url: protocol::diagram_url(window.app_handle()),
        version: env!("CARGO_PKG_VERSION").to_string(),
    }
}

#[tauri::command]
fn read_document(state: State<'_, AppState>, path: String) -> Result<Document, String> {
    let doc = document::read_document(Path::new(&path), state.config.security.max_document_bytes)?;
    state.add_document(&doc);
    Ok(doc)
}

/// Read a document for speculative preloading without granting its directory
/// access yet. Opening it for real still goes through `read_document`, which
/// adds the directory to the open-root set.
#[tauri::command]
fn peek_document(state: State<'_, AppState>, path: String) -> Result<Document, String> {
    document::read_document(Path::new(&path), state.config.security.max_document_bytes)
}

/// Cheap metadata check used before re-reading a cached page.
#[tauri::command]
fn document_info(path: String) -> Result<document::DocumentInfo, String> {
    document::info(Path::new(&path))
}

/// Grant a document's directory access without re-reading its contents. Used
/// when a prefetched page is shown so its images and relative links resolve
/// before the background freshness check finishes.
#[tauri::command]
fn authorize_document(state: State<'_, AppState>, path: String) -> Result<(), String> {
    let canonical = security::canonicalize(Path::new(&path))?;
    let meta = std::fs::metadata(&canonical)
        .map_err(|e| format!("Cannot read {}: {e}", canonical.display()))?;
    if !meta.is_file() {
        return Err(format!("Not a regular file: {}", canonical.display()));
    }
    if let Some(dir) = canonical.parent() {
        if let Ok(canonical_dir) = PathBuf::from(dir).canonicalize() {
            if let Ok(mut dirs) = state.open_dirs.lock() {
                dirs.insert(canonical_dir);
            }
        }
    }
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PathCompletion {
    name: String,
    /// Replacement for the token being completed, keeping the user's style
    /// (relative, absolute, or `~/...`).
    replacement: String,
    directory: bool,
}

fn fuzzy_subsequence(needle: &str, haystack: &str) -> bool {
    if needle.is_empty() {
        return true;
    }
    let needle = needle.to_lowercase();
    let haystack = haystack.to_lowercase();
    let mut chars = haystack.chars();
    for wanted in needle.chars() {
        loop {
            match chars.next() {
                Some(candidate) if candidate == wanted => break,
                Some(_) => continue,
                None => return false,
            }
        }
    }
    true
}

fn complete_path_entries(base: &str, token: &str) -> Vec<PathCompletion> {
    if token.len() > MAX_COMPLETION_TOKEN {
        return Vec::new();
    }
    if token == "~" {
        return vec![PathCompletion {
            name: "~".into(),
            replacement: "~/".into(),
            directory: true,
        }];
    }

    let (dir_part, name_prefix) = match token.rfind('/') {
        Some(index) => (&token[..=index], &token[index + 1..]),
        None => ("", token),
    };

    let base_dir = if base.trim().is_empty() {
        std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
    } else {
        PathBuf::from(base)
    };

    let lookup = if dir_part.is_empty() {
        base_dir
    } else if let Some(rest) = dir_part.strip_prefix("~/") {
        match directories::BaseDirs::new() {
            Some(base_dirs) if rest.is_empty() => base_dirs.home_dir().to_path_buf(),
            Some(base_dirs) => base_dirs.home_dir().join(rest),
            None => return Vec::new(),
        }
    } else if dir_part.starts_with('/') {
        PathBuf::from(dir_part)
    } else {
        base_dir.join(dir_part)
    };

    let Ok(read_dir) = std::fs::read_dir(&lookup) else {
        return Vec::new();
    };

    let mut entries = Vec::new();
    for entry in read_dir.flatten().take(MAX_PATH_SCAN) {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.is_empty()
            || !fuzzy_subsequence(name_prefix, &name)
            || (name.starts_with('.') && !name_prefix.starts_with('.'))
        {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let directory = meta.is_dir();
        if !directory && !meta.is_file() {
            continue;
        }
        entries.push(PathCompletion {
            name: name.clone(),
            replacement: format!("{dir_part}{name}{}", if directory { "/" } else { "" }),
            directory,
        });
    }

    entries.sort_by(|a, b| {
        b.directory
            .cmp(&a.directory)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });
    entries.truncate(MAX_PATH_COMPLETIONS);
    entries
}

#[tauri::command]
fn complete_path(base: String, token: String) -> Vec<PathCompletion> {
    complete_path_entries(&base, &token)
}

fn command_history_path() -> PathBuf {
    config::config_dir().join("command-history")
}

fn load_command_history_file(path: &Path) -> Vec<String> {
    let Ok(text) = std::fs::read_to_string(path) else {
        return Vec::new();
    };
    let mut history: Vec<String> = text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(str::to_string)
        .collect();
    if history.len() > MAX_COMMAND_HISTORY {
        history.drain(..history.len() - MAX_COMMAND_HISTORY);
    }
    history
}

fn append_command_history_file(path: &Path, command: &str) -> Result<(), String> {
    let command = command.trim();
    if command.is_empty() {
        return Ok(());
    }
    if command.len() > MAX_COMMAND_LENGTH || command.contains('\n') || command.contains('\r') {
        return Err("Invalid command history entry".into());
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Could not create config directory: {e}"))?;
    }
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(|e| format!("Could not open command history: {e}"))?;
    use std::io::Write;
    writeln!(file, "{command}").map_err(|e| format!("Could not write command history: {e}"))
}

#[tauri::command]
fn load_command_history() -> Vec<String> {
    load_command_history_file(&command_history_path())
}

#[tauri::command]
fn append_command_history(command: String) -> Result<(), String> {
    append_command_history_file(&command_history_path(), &command)
}

#[tauri::command]
fn set_watch(
    window: Window,
    state: State<'_, AppState>,
    path: Option<String>,
) -> Result<(), String> {
    let label = window.label().to_string();
    state.watchers.unwatch(&label);
    if !state.config.ui.watch {
        return Ok(());
    }
    if let Some(path) = path {
        state
            .watchers
            .watch(window.app_handle().clone(), label, Path::new(&path))?;
    }
    Ok(())
}

#[tauri::command]
fn render_graphviz(
    state: State<'_, AppState>,
    source: String,
    theme: GraphvizTheme,
) -> Result<String, String> {
    graphviz::render(
        &source,
        &theme,
        state.config.security.max_diagram_bytes,
        state.config.security.diagram_timeout_ms,
    )
}

#[tauri::command]
fn resolve_link(
    state: State<'_, AppState>,
    base: String,
    href: String,
) -> Result<LinkResolution, String> {
    if base.is_empty() {
        if href.trim().is_empty() || href.trim_start().starts_with('#') {
            return Ok(LinkResolution {
                kind: security::LinkKind::Anchor,
                path: None,
                hash: href.trim_start_matches('#').to_string(),
                href,
            });
        }
        if security::external_url_allowed(&href) {
            return Ok(LinkResolution {
                kind: security::LinkKind::External,
                path: None,
                hash: String::new(),
                href,
            });
        }
        return Err("Relative links are unavailable for stdin documents".into());
    }

    let roots = state.local_roots();
    let base_path = security::validate_in_roots(Path::new(&base), &roots)?;
    security::resolve_link(&base_path, &href, &roots)
}

#[tauri::command]
fn open_target(app: AppHandle, state: State<'_, AppState>, target: String) -> Result<(), String> {
    if let Ok(url) = url::Url::parse(&target) {
        match url.scheme() {
            "http" | "https" | "mailto" | "tel" => {
                if !security::external_url_allowed(&target) {
                    return Err("Unsafe or invalid URL".into());
                }
                return app
                    .opener()
                    .open_url(target, None::<&str>)
                    .map_err(|e| format!("Could not open link: {e}"));
            }
            "file" => {
                let path = url
                    .to_file_path()
                    .map_err(|_| "Invalid file URL".to_string())?;
                let roots = state.local_roots();
                let path = security::validate_in_roots(&path, &roots)?;
                return app
                    .opener()
                    .open_path(path.to_string_lossy().into_owned(), None::<&str>)
                    .map_err(|e| format!("Could not open path: {e}"));
            }
            scheme => return Err(format!("Blocked URL scheme: {scheme}:")),
        }
    }

    let roots = state.local_roots();
    let path = security::validate_in_roots(Path::new(&target), &roots)?;
    app.opener()
        .open_path(path.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|e| format!("Could not open path: {e}"))
}

#[tauri::command]
fn open_new_window(
    app: AppHandle,
    state: State<'_, AppState>,
    path: Option<String>,
) -> Result<(), String> {
    create_document_window(&app, &state, path.as_deref().map(Path::new)).map(|_| ())
}

pub fn run() {
    env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("warn")).init();

    let cli = Cli::parse();
    let loaded = config::load(cli.config.as_deref());
    let mut config = loaded.config;
    config.apply_cli(&cli);

    let initial = if cli.reads_stdin() {
        match document::read_stdin(config.security.max_document_bytes) {
            Ok(doc) => Initial {
                document: Some(doc),
                error: None,
            },
            Err(err) => Initial {
                document: None,
                error: Some(err),
            },
        }
    } else if let Some(path) = cli.file_path() {
        match document::read_document(&path, config.security.max_document_bytes) {
            Ok(doc) => Initial {
                document: Some(doc),
                error: None,
            },
            Err(err) => Initial {
                document: None,
                error: Some(err),
            },
        }
    } else {
        Initial::default()
    };

    let state = AppState::new(
        config,
        loaded.path.clone(),
        initial.clone(),
        loaded.warning.clone(),
    );

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            let state = app.state::<AppState>();
            let Ok(cli) = Cli::try_parse_from(&argv) else {
                return;
            };
            let path = resolve_cli_path(cli.file_path(), Path::new(&cwd));
            let force_new = cli.new_window;

            if state.config.ui.single_instance_reuse && !force_new {
                if !focus_main(app) {
                    let _ = create_document_window(app, &state, path.as_deref());
                    return;
                }
                if let Some(path) = path {
                    match document::read_document(&path, state.config.security.max_document_bytes) {
                        Ok(doc) => {
                            state.add_document(&doc);
                            let _ = app.emit_to("main", "open-document", doc);
                        }
                        Err(err) => emit_error(app, err),
                    }
                }
                return;
            }

            if path.is_none() && !force_new && focus_main(app) {
                return;
            }
            if let Err(err) = create_document_window(app, &state, path.as_deref()) {
                eprintln!("zorgon: {err}");
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            bootstrap,
            read_document,
            peek_document,
            document_info,
            authorize_document,
            complete_path,
            load_command_history,
            append_command_history,
            set_watch,
            render_graphviz,
            resolve_link,
            open_target,
            open_new_window
        ])
        .register_uri_scheme_protocol("zorgon", protocol::handle_image)
        .register_uri_scheme_protocol("diagram", protocol::handle_diagram)
        .setup(|app| {
            let state = app.state::<AppState>();
            let initial = state.initial.lock().map(|i| i.clone()).unwrap_or_default();
            build_window(app.handle(), "main", &initial).map_err(std::io::Error::other)?;
            if let Some(doc) = initial.document.as_ref() {
                start_watcher(app.handle(), &state, "main", doc);
            }
            Ok(())
        });

    if let Err(err) = builder.run(tauri::generate_context!()) {
        eprintln!("zorgon: fatal: {err}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn window_labels_are_unique() {
        let state = AppState::new(
            Config::default(),
            PathBuf::from("/tmp/zorgon/config.toml"),
            Initial::default(),
            None,
        );
        assert_eq!(state.next_window_label(), "doc-1");
        assert_eq!(state.next_window_label(), "doc-2");
    }

    #[test]
    fn path_completion_filters_and_sorts() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir(root.join("docs")).unwrap();
        std::fs::create_dir(root.join(".git")).unwrap();
        std::fs::write(root.join("README.md"), "# readme").unwrap();
        std::fs::write(root.join("notes.md"), "# notes").unwrap();
        std::fs::write(root.join(".hidden.md"), "# hidden").unwrap();
        let base = root.to_string_lossy();

        let entries = complete_path_entries(&base, "re");
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, "README.md");
        assert_eq!(entries[0].replacement, "README.md");
        assert!(!entries[0].directory);

        let entries = complete_path_entries(&base, "rme");
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, "README.md");

        let entries = complete_path_entries(&base, "");
        assert_eq!(entries[0].name, "docs");
        assert!(entries[0].directory);
        assert_eq!(entries[0].replacement, "docs/");
        assert!(entries.iter().all(|entry| !entry.name.starts_with('.')));

        let entries = complete_path_entries(&base, ".g");
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, ".git");
    }

    #[test]
    fn path_completion_keeps_relative_and_absolute_style() {
        let dir = tempfile::tempdir().unwrap();
        let docs = dir.path().join("docs");
        std::fs::create_dir(&docs).unwrap();
        std::fs::write(docs.join("guide.md"), "# guide").unwrap();
        let base = dir.path().to_string_lossy();

        let entries = complete_path_entries(&base, "docs/g");
        assert_eq!(entries[0].replacement, "docs/guide.md");

        let entries = complete_path_entries(&base, "docs/gd");
        assert_eq!(entries[0].replacement, "docs/guide.md");

        let token = format!("{}/docs/g", dir.path().display());
        let entries = complete_path_entries(&base, &token);
        assert_eq!(
            entries[0].replacement,
            format!("{}/docs/guide.md", dir.path().display())
        );
    }

    #[test]
    fn command_history_round_trips() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("command-history");
        assert!(load_command_history_file(&path).is_empty());

        append_command_history_file(&path, "open README.md").unwrap();
        append_command_history_file(&path, "theme base16-nord").unwrap();
        assert_eq!(
            load_command_history_file(&path),
            vec!["open README.md", "theme base16-nord"]
        );

        assert!(append_command_history_file(&path, "bad\ncommand").is_err());
    }

    #[test]
    fn path_completion_handles_missing_directories() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().to_string_lossy();
        assert!(complete_path_entries(&base, "missing/").is_empty());
        assert!(complete_path_entries(&base, &"x".repeat(MAX_COMPLETION_TOKEN + 1)).is_empty());
    }
}
