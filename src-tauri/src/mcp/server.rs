use super::*;
use http_body_util::{BodyExt, Full, Limited};
use hyper::{
    body::{Bytes, Incoming},
    server::conn::http1,
    service::service_fn,
    Request, Response,
};
use std::{convert::Infallible, time::Duration};

pub(super) async fn serve(
    app: AppHandle,
    listener: std::net::TcpListener,
    mut stop: oneshot::Receiver<()>,
) {
    let Ok(socket) = tokio::net::TcpListener::from_std(listener) else {
        return;
    };
    let mut tasks = tokio::task::JoinSet::new();
    loop {
        tokio::select! {
            _ = &mut stop => break,
            Some(_) = tasks.join_next(), if !tasks.is_empty() => {},
            Ok((stream, _)) = socket.accept() => {
                if tasks.len() >= 16 { continue }
                let app = app.clone();
                tasks.spawn(async move {
                    let service = service_fn(move |req| handle(app.clone(), req));
                    let connection = http1::Builder::new()
                        .keep_alive(false)
                        .max_buf_size(32768)
                        .serve_connection(hyper_util::rt::TokioIo::new(stream),service);
                    let _ = tokio::time::timeout(Duration::from_secs(42),connection).await;
                });
            }
        }
    }
}
async fn handle(
    app: AppHandle,
    req: Request<Incoming>,
) -> Result<Response<Full<Bytes>>, Infallible> {
    let respond = |code: u16, data: String, session: &str| {
        let mut r = Response::builder()
            .status(code)
            .header("Content-Type", "application/json")
            .header("Cache-Control", "no-store");
        if !session.is_empty() {
            r = r.header("Mcp-Session-Id", session);
        }
        if code == 405 {
            r = r.header("Allow", "POST, DELETE");
        }
        Ok(r.body(Full::new(Bytes::from(data))).unwrap_or_default())
    };
    let fail = |code| respond(code, String::new(), "");
    let header = |name: &str| {
        req.headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
    };
    if req.uri().path_and_query().map(|p| p.as_str()) != Some("/mcp") {
        return fail(404);
    }
    let state = app.state::<AppState>();
    let session = header("mcp-session-id").to_owned();
    {
        let mut m = state.mcp.0.lock();
        let port = m.config.port;
        let Some(r) = &mut m.running else {
            return fail(503);
        };
        if let Err(code) = authorize(req.headers(), port, &r.token) {
            return fail(code);
        }
        if !session.is_empty() && !r.clients.contains_key(&session) {
            return fail(404);
        }
        if req.method() == "DELETE" {
            r.clients.remove(&session);
            r.pending.retain(|_, p| p.session != session);
            drop(m);
            changed(&app);
            return fail(204);
        }
    }
    if req.method() != "POST" {
        return fail(405);
    }
    if header("content-type").split(';').next() != Some("application/json") {
        return fail(415);
    }
    let Ok(Ok(bytes)) = tokio::time::timeout(
        Duration::from_secs(8),
        Limited::new(req.into_body(), 1048576).collect(),
    )
    .await
    else {
        return fail(413);
    };
    let Ok(v) = serde_json::from_slice::<Value>(&bytes.to_bytes()) else {
        return respond(
            400,
            json!({"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}})
                .to_string(),
            "",
        );
    };
    let (code, out, sid) = protocol::dispatch(&app, session, v).await;
    respond(code, out, &sid)
}

fn authorize(headers: &hyper::HeaderMap, port: u16, token: &str) -> Result<(), u16> {
    if headers.get_all("host").iter().count() != 1
        || headers.get("host").and_then(|v| v.to_str().ok())
            != Some(format!("127.0.0.1:{port}").as_str())
        || headers.contains_key("origin")
    {
        return Err(403);
    }
    if headers.get_all("authorization").iter().count() != 1
        || headers.get("authorization").and_then(|v| v.to_str().ok())
            != Some(format!("Bearer {token}").as_str())
    {
        return Err(401);
    }
    if let Some(version) = headers.get("mcp-protocol-version") {
        if !matches!(
            version.to_str(),
            Ok("2025-03-26" | "2025-06-18" | "2025-11-25")
        ) {
            return Err(400);
        }
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn requires_local_host_and_current_token() {
        let mut headers = hyper::HeaderMap::new();
        headers.insert("host", "127.0.0.1:17391".parse().unwrap());
        assert_eq!(authorize(&headers, 17391, "a"), Err(401));
        headers.insert("authorization", "Bearer a".parse().unwrap());
        assert!(authorize(&headers, 17391, "a").is_ok());
        assert_eq!(authorize(&headers, 17391, "b"), Err(401));
        assert_eq!(authorize(&headers, 17392, "a"), Err(403));
        headers.insert("origin", "null".parse().unwrap());
        assert_eq!(authorize(&headers, 17391, "a"), Err(403));
    }
}
