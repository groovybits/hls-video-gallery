// SPDX-License-Identifier: MIT
//! Read-only loopback viewer. Only compiled assets and catalogued members are served.
use crate::archive;
use axum::{
    body::Body,
    extract::{Path, Request, State},
    http::{header, HeaderMap, HeaderValue, Method, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use std::{
    io::{self, SeekFrom, Write},
    net::Ipv4Addr,
    path::PathBuf,
};
use tokio::{
    fs::File,
    io::{AsyncReadExt, AsyncSeekExt},
    net::TcpListener,
    task,
};
use tokio_util::io::ReaderStream;

const CSP: &str = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; connect-src 'self'; media-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

fn permitted(host: &str, request: &Request) -> bool {
    let headers = request.headers();
    let mut hosts = headers.get_all(header::HOST).iter();
    let mut origins = headers.get_all(header::ORIGIN).iter();
    let mut sites = headers.get_all("sec-fetch-site").iter();
    request.uri().authority().is_none()
        && hosts
            .next()
            .is_some_and(|h| h.as_bytes() == host.as_bytes())
        && hosts.next().is_none()
        && origins
            .next()
            .is_none_or(|h| h.as_bytes() == format!("http://{host}").as_bytes())
        && origins.next().is_none()
        && sites
            .next()
            .is_none_or(|h| matches!(h.as_bytes(), b"same-origin" | b"none"))
        && sites.next().is_none()
}

async fn guard(State(host): State<String>, request: Request, next: Next) -> Response {
    let mut response = if permitted(&host, &request) {
        next.run(request).await
    } else {
        StatusCode::FORBIDDEN.into_response()
    };
    let headers = response.headers_mut();
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static(CSP),
    );
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    headers.insert(
        "cross-origin-resource-policy",
        HeaderValue::from_static("same-origin"),
    );
    response
}

async fn catalog(State(root): State<PathBuf>) -> Result<Json<serde_json::Value>, StatusCode> {
    task::spawn_blocking(move || archive::catalog(&root).ok())
        .await
        .ok()
        .flatten()
        .map(Json)
        .ok_or(StatusCode::INTERNAL_SERVER_ERROR)
}

// Convert one HTTP byte range to an exclusive interval. Fetching several
// ranges in one request is intentionally unsupported.
fn range(bytes: &str, len: u64) -> Option<std::ops::Range<u64>> {
    let decimal = |s: &str| -> Option<u64> {
        if !s.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        s.parse().ok()
    };
    let (unit, request) = bytes.split_once('=')?;
    if !unit.eq_ignore_ascii_case("bytes") {
        return None;
    }
    let (left, right) = request.split_once('-')?;
    let start = if left.is_empty() {
        len.saturating_sub(decimal(right)?)
    } else {
        decimal(left)?
    };
    let end = if right.is_empty() || left.is_empty() {
        len
    } else {
        decimal(right)?.saturating_add(1).min(len)
    };
    (start < end).then_some(start..end)
}

async fn media(
    State(root): State<PathBuf>,
    Path((id, name)): Path<(String, String)>,
    method: Method,
    headers: HeaderMap,
) -> Result<Response, StatusCode> {
    let mime = match name.rsplit('.').next() {
        Some("mp4") => "video/mp4",
        Some("mov") => "video/quicktime",
        Some("ts") => "video/mp2t",
        Some("webm") => "video/webm",
        Some("mkv") => "video/x-matroska",
        _ => return Err(StatusCode::NOT_FOUND),
    };
    let opened = task::spawn_blocking(move || archive::open_media(&root, &id, &name).ok())
        .await
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
        .ok_or(StatusCode::NOT_FOUND)?;
    let mut file = File::from_std(opened);
    let len = file
        .metadata()
        .await
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
        .len();
    let mut response = Response::builder().header(header::ACCEPT_RANGES, "bytes");
    let mut bounds = 0..len;
    // There is no strong validator for If-Range. Send the full file in that case.
    if method == Method::GET && !headers.contains_key(header::IF_RANGE) {
        let mut values = headers.get_all(header::RANGE).iter();
        if let Some(value) = values.next() {
            let interval = value.to_str().ok().and_then(|s| range(s, len));
            let Some(part) = interval.filter(|_| values.next().is_none()) else {
                return response
                    .status(StatusCode::RANGE_NOT_SATISFIABLE)
                    .header(header::CONTENT_RANGE, format!("bytes */{len}"))
                    .body(Body::empty())
                    .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR);
            };
            response = response.status(StatusCode::PARTIAL_CONTENT).header(
                header::CONTENT_RANGE,
                format!("bytes {}-{}/{len}", part.start, part.end - 1),
            );
            bounds = part;
        }
    }
    let size = bounds.end - bounds.start;
    let body = if method == Method::HEAD {
        Body::empty()
    } else {
        if bounds.start > 0 {
            file.seek(SeekFrom::Start(bounds.start))
                .await
                .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
        }
        Body::from_stream(ReaderStream::with_capacity(file.take(size), 64 * 1024))
    };
    response
        .header(header::CONTENT_TYPE, mime)
        .header(header::CONTENT_LENGTH, size)
        .body(body)
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
}

pub async fn serve(root: PathBuf, port: u16) -> io::Result<()> {
    archive::directory(&root, false)
        .map_err(|_| io::Error::other("Cannot open the tape library"))?;
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).await?;
    let host = listener.local_addr()?.to_string();
    let app = Router::new()
        .route(
            "/",
            get(async || axum::response::Html(include_str!("../web/index.html"))),
        )
        .route(
            "/app.css",
            get(async || {
                (
                    [(header::CONTENT_TYPE, "text/css; charset=utf-8")],
                    include_str!("../web/app.css"),
                )
            }),
        )
        .route(
            "/app.js",
            get(async || {
                (
                    [(header::CONTENT_TYPE, "text/javascript; charset=utf-8")],
                    include_str!("../web/app.js"),
                )
            }),
        )
        .route(
            "/catalog.wasm",
            get(async || {
                (
                    [(header::CONTENT_TYPE, "application/wasm")],
                    include_bytes!("../web/catalog.wasm").as_slice(),
                )
            }),
        )
        .route("/api/tapes", get(catalog))
        .route("/media/{id}/{name}", get(media))
        .with_state(root)
        .layer(middleware::from_fn_with_state(host.clone(), guard));
    println!("http://{host}/");
    io::stdout().flush()?;
    axum::serve(listener, app).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn byte_bounds() {
        assert_eq!(range("bytes=0-1", 9), Some(0..2));
        assert_eq!(range("bytes=3-", 9), Some(3..9));
        assert_eq!(range("bytes=-2", 9), Some(7..9));
        assert_eq!(range("bytes=-99", 9), Some(0..9));
        assert_eq!(range("bytes=5-100", 9), Some(5..9));
        for invalid in [
            "bytes=9-",
            "bytes=8-2",
            "bytes=1-2,3-4",
            "bytes=-0",
            "bytes=+1-2",
            "words=0-1",
            "bytes=-",
        ] {
            assert_eq!(range(invalid, 9), None);
        }
    }

    #[test]
    fn local_origin_only() {
        let host = "127.0.0.1:9999";
        let request = || {
            Request::builder()
                .uri("/api/tapes")
                .header(header::HOST, host)
        };
        let allowed = |builder: axum::http::request::Builder| {
            permitted(host, &builder.body(Body::empty()).unwrap())
        };
        assert!(allowed(request()));
        assert!(allowed(
            request()
                .header(header::ORIGIN, "http://127.0.0.1:9999")
                .header("sec-fetch-site", "same-origin")
        ));
        assert!(!allowed(request().header(header::HOST, host)));
        assert!(!allowed(
            Request::builder().header(header::HOST, "localhost:9999")
        ));
        assert!(!allowed(request().header("sec-fetch-site", "cross-site")));
        assert!(!allowed(request().header("sec-fetch-site", "same-site")));
        assert!(!allowed(
            request().header(header::ORIGIN, "http://127.0.0.1:1111")
        ));
    }
}
