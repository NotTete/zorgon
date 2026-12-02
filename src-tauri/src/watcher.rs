use notify::{EventKind, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

#[derive(Clone, Serialize)]
struct ChangePayload {
    path: String,
}

struct WatchHandle {
    stop: Arc<AtomicBool>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl Drop for WatchHandle {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

#[derive(Default)]
pub struct WatcherRegistry {
    handles: Mutex<HashMap<String, WatchHandle>>,
}

impl WatcherRegistry {
    pub fn watch(&self, app: AppHandle, label: String, path: &Path) -> Result<(), String> {
        let path = path
            .canonicalize()
            .map_err(|e| format!("Cannot watch {}: {e}", path.display()))?;
        let parent = path
            .parent()
            .ok_or_else(|| "Document has no parent directory".to_string())?
            .to_path_buf();
        let target_name = path
            .file_name()
            .ok_or_else(|| "Document has no file name".to_string())?
            .to_os_string();

        {
            let mut handles = self.handles.lock().map_err(|_| "Watcher lock poisoned")?;
            handles.remove(&label);
        }

        let stop = Arc::new(AtomicBool::new(false));
        let stop_thread = stop.clone();
        let target_for_thread = path.clone();
        let label_for_thread = label.clone();
        let app_for_thread = app.clone();

        let (tx, rx) = mpsc::channel();
        let mut watcher = notify::recommended_watcher(move |res| {
            let _ = tx.send(res);
        })
        .map_err(|e| format!("Could not create file watcher: {e}"))?;
        watcher
            .watch(&parent, RecursiveMode::NonRecursive)
            .map_err(|e| format!("Could not watch {}: {e}", parent.display()))?;

        let thread = std::thread::spawn(move || {
            let _watcher = watcher;
            while !stop_thread.load(Ordering::Relaxed) {
                match rx.recv_timeout(Duration::from_millis(250)) {
                    Ok(Ok(event)) => {
                        let relevant = matches!(
                            event.kind,
                            EventKind::Create(_)
                                | EventKind::Modify(_)
                                | EventKind::Remove(_)
                                | EventKind::Any
                        ) && event.paths.iter().any(|p| {
                            p == &target_for_thread
                                || (p.file_name() == Some(target_name.as_os_str())
                                    && p.parent() == Some(parent.as_path()))
                        });
                        if !relevant {
                            continue;
                        }
                        // Coalesce atomic saves and editor write bursts.
                        loop {
                            match rx.recv_timeout(Duration::from_millis(150)) {
                                Ok(_) => continue,
                                Err(mpsc::RecvTimeoutError::Timeout) => break,
                                Err(mpsc::RecvTimeoutError::Disconnected) => return,
                            }
                        }
                        if stop_thread.load(Ordering::Relaxed) {
                            break;
                        }
                        let payload = ChangePayload {
                            path: target_for_thread.to_string_lossy().into_owned(),
                        };
                        let _ =
                            app_for_thread.emit_to(&label_for_thread, "document-changed", payload);
                    }
                    Ok(Err(err)) => {
                        eprintln!("zorgon: watch error: {err}");
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => {}
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                }
            }
        });

        let mut handles = self.handles.lock().map_err(|_| "Watcher lock poisoned")?;
        handles.insert(
            label,
            WatchHandle {
                stop,
                thread: Some(thread),
            },
        );
        Ok(())
    }

    pub fn unwatch(&self, label: &str) {
        if let Ok(mut handles) = self.handles.lock() {
            handles.remove(label);
        }
    }
}
