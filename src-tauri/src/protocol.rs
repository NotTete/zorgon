use std::path::{Component, Path, PathBuf};
use tauri::http::{header, Response, StatusCode};
use tauri::{AppHandle, Manager, Runtime};

use crate::security;
use crate::AppState;

const DIAGRAM_CSP: &str = "default-src 'none'; script-src 'self' diagram: diagram://localhost; style-src 'self' 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

fn text_response(status: StatusCode, message: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .body(message.as_bytes().to_vec())
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

pub fn handle_image<R: Runtime>(
    ctx: tauri::UriSchemeContext<'_, R>,
    request: tauri::http::Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    let app = ctx.app_handle();
    let state = app.state::<AppState>();

    let mut requested: Option<String> = None;
    if let Some(query) = request.uri().query() {
        for (key, value) in url::form_urlencoded::parse(query.as_bytes()) {
            if key == "p" {
                requested = Some(value.into_owned());
                break;
            }
        }
    }
    let Some(requested) = requested else {
        return text_response(StatusCode::BAD_REQUEST, "Missing image path");
    };

    let roots = state.local_roots();
    let path = Path::new(&requested);
    let canonical =
        match security::validate_image_path(path, &roots, state.config.security.max_image_bytes) {
            Ok(path) => path,
            Err(err) => return text_response(StatusCode::FORBIDDEN, &err),
        };

    let mime = mime_guess::from_path(&canonical).first_or_octet_stream();
    if !mime.as_ref().starts_with("image/") {
        return text_response(StatusCode::FORBIDDEN, "Not an image");
    }

    match std::fs::read(&canonical) {
        Ok(bytes) if bytes.len() as u64 <= state.config.security.max_image_bytes => {
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, mime.as_ref())
                .header(header::CONTENT_LENGTH, bytes.len())
                .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
                .header(header::CACHE_CONTROL, "no-store")
                .body(bytes)
                .unwrap_or_else(|_| {
                    text_response(StatusCode::INTERNAL_SERVER_ERROR, "Response error")
                })
        }
        Ok(_) => text_response(StatusCode::PAYLOAD_TOO_LARGE, "Image too large"),
        Err(err) => text_response(StatusCode::NOT_FOUND, &format!("Image not found: {err}")),
    }
}

fn safe_asset_path(raw: &str) -> Option<PathBuf> {
    let path = Path::new(raw);
    let mut out = PathBuf::new();
    for component in path.components() {
        match component {
            Component::Normal(part) => out.push(part),
            Component::CurDir => {}
            Component::RootDir | Component::Prefix(_) | Component::ParentDir => return None,
        }
    }
    if out.as_os_str().is_empty() {
        out.push("diagram.html");
    }
    let extension = out.extension().and_then(|e| e.to_str()).unwrap_or_default();
    if matches!(
        extension,
        "html" | "js" | "mjs" | "css" | "svg" | "woff" | "woff2" | "ttf" | "json" | "map"
    ) {
        Some(out)
    } else {
        None
    }
}

/// Serves the diagram harness from an isolated custom-protocol origin.
pub fn handle_diagram<R: Runtime>(
    ctx: tauri::UriSchemeContext<'_, R>,
    request: tauri::http::Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    let raw = request.uri().path().trim_start_matches('/');
    let Some(path) = safe_asset_path(raw) else {
        return text_response(StatusCode::NOT_FOUND, "Not found");
    };
    let resolver = ctx.app_handle().asset_resolver();
    let Some(asset) = resolver.get(path.to_string_lossy().into_owned()) else {
        return text_response(StatusCode::NOT_FOUND, "Not found");
    };
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, asset.mime_type())
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header("Content-Security-Policy", DIAGRAM_CSP)
        .header(header::CACHE_CONTROL, "no-store")
        .body(asset.bytes().to_vec())
        .unwrap_or_else(|_| text_response(StatusCode::INTERNAL_SERVER_ERROR, "Response error"))
}

pub fn diagram_url(app: &AppHandle) -> String {
    if app.asset_resolver().get("diagram.html".into()).is_some() {
        "diagram://localhost/diagram.html".to_string()
    } else {
        "diagram.html".to_string()
    }
}
