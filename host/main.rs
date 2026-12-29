#![forbid(unsafe_code)]
mod api;
mod store;
use axum::{
    Router,
    extract::{DefaultBodyLimit, Request, State},
    http::{Method, StatusCode as Status, Uri, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{any, get},
};
use hyper_util::{rt::TokioIo, service::TowerToHyperService};
use netbaiam::{
    AuthService,
    server::{self, RouteModules, ServerConfig, ServerOptions},
};
use std::{
    env, fs,
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant},
};
use store::ResultBox;
use tokio::{
    net::TcpListener,
    sync::{Semaphore, oneshot, watch},
    time::timeout,
};
use tokio_rustls::{
    TlsAcceptor,
    rustls::{
        ServerConfig as TLS,
        pki_types::{CertificateDer, PrivatePkcs8KeyDer},
    },
};

struct App {
    iam: Arc<AuthService>,
    host: String,
    upstream: reqwest::Url,
    http: reqwest::Client,
}

const POLICY: &str = "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

async fn guard(State(app): State<Arc<App>>, request: Request, next: Next) -> Response {
    let start = Instant::now();
    let headers = request.headers();
    if headers.get(header::HOST).and_then(|v| v.to_str().ok()) != Some(&app.host)
        || (request.method() != Method::GET
            && (headers.get(header::ORIGIN).and_then(|v| v.to_str().ok())
                != Some(&format!("https://{}", app.host))
                || headers.get("x-netba-console").and_then(|v| v.to_str().ok()) != Some("1")))
    {
        return Status::FORBIDDEN.into_response();
    }
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    headers.insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
    headers.insert("x-content-type-options", "nosniff".parse().unwrap());
    headers.insert("referrer-policy", "same-origin".parse().unwrap());
    headers.insert("content-security-policy", POLICY.parse().unwrap());
    if let Ok(timing) = format!("app;dur={:.2}", start.elapsed().as_secs_f64() * 1000.).parse() {
        headers.insert("server-timing", timing);
    }
    response
}

fn immutable_chunk(name: &str) -> bool {
    let Some(stem) = name.strip_suffix(".js") else {
        return false;
    };
    let swc = |hash: &str| {
        hash.len() == 12 && hash.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    };
    if let Some(hash) = stem.strip_prefix("_netba/c/") {
        return swc(hash);
    }
    // Readable SWC builds share this prefix with the original esbuild output.
    stem.strip_prefix("_netba/chunks/chunk-")
        .is_some_and(|hash| {
            swc(hash)
                || (hash.len() == 8 && hash.bytes().all(|b| matches!(b, b'A'..=b'Z' | b'2'..=b'7')))
        })
}

async fn assets(method: Method, uri: Uri) -> Result<Response, Status> {
    let name = uri.path().trim_start_matches('/');
    let name = if name.is_empty() { "index.html" } else { name };
    if method != Method::GET
        || name.split('/').any(|part| {
            part.is_empty()
                || part.starts_with('.')
                || !part
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"_-.".contains(&c))
        })
    {
        return Err(Status::NOT_FOUND);
    }
    let mime = match name.rsplit('.').next() {
        Some("html") => "text/html; charset=utf-8",
        Some("js") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("svg") => "image/svg+xml",
        _ => return Err(Status::NOT_FOUND),
    };
    let bytes = tokio::fs::read(Path::new("dist").join(name))
        .await
        .map_err(|_| Status::NOT_FOUND)?;
    let cache = if immutable_chunk(name) {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    Ok((
        [
            (header::CONTENT_TYPE, mime),
            (header::CACHE_CONTROL, cache),
            ("x-content-type-options".parse().unwrap(), "nosniff"),
            ("referrer-policy".parse().unwrap(), "same-origin"),
            ("content-security-policy".parse().unwrap(), POLICY),
        ],
        bytes,
    )
        .into_response())
}

// Close idle keep-alive connections immediately, but let an active handler
// finish while its IAM backend is still running.
async fn serve(listener: TcpListener, tls: TlsAcceptor, router: Router) -> ResultBox<()> {
    let limit = Arc::new(Semaphore::new(96));
    let mut tasks = tokio::task::JoinSet::new();
    let (drain, _) = watch::channel(());
    let shutdown = tokio::signal::ctrl_c();
    tokio::pin!(shutdown);
    let result = loop {
        let socket = tokio::select! {
            signal = &mut shutdown => break signal,
            Some(_) = tasks.join_next() => continue,
            incoming = listener.accept() => match incoming {
                Ok((socket,_)) => socket,
                Err(error) => break Err(error),
            },
        };
        let Ok(permit) = limit.clone().try_acquire_owned() else {
            continue;
        };
        let acceptor = tls.clone();
        let service = TowerToHyperService::new(router.clone());
        let mut draining = drain.subscribe();
        tasks.spawn(async move {
            let _permit = permit;
            let stream = tokio::select! {
                _ = draining.changed() => return,
                handshake = timeout(Duration::from_secs(5),acceptor.accept(socket)) => {
                    let Ok(Ok(stream)) = handshake else {return};
                    stream
                }
            };
            let connection = hyper::server::conn::http1::Builder::new()
                .serve_connection(TokioIo::new(stream), service);
            tokio::pin!(connection);
            tokio::select! {
                _ = draining.changed() => {
                    connection.as_mut().graceful_shutdown();
                    let _ = connection.await;
                },
                _ = timeout(Duration::from_secs(60),&mut connection) => {},
            }
        });
    };
    drop(listener);
    drop(drain);
    let wait = async { while tasks.join_next().await.is_some() {} };
    if timeout(Duration::from_secs(20), wait).await.is_err() {
        tasks.shutdown().await;
        return Err("console request drain timed out".into());
    }
    Ok(result?)
}

async fn supervise(
    frontend: impl Future<Output = ResultBox<()>>,
    mut backend: tokio::task::JoinHandle<Result<(), server::ServerError>>,
    stop: oneshot::Sender<()>,
) -> ResultBox<()> {
    tokio::select! {
        result = &mut backend => {
            result??;
            Err("IAM stopped before the console".into())
        },
        result = frontend => {
            let _ = stop.send(());
            match timeout(Duration::from_secs(20), &mut backend).await {
                Ok(stopped) => stopped??,
                Err(_) => {
                    backend.abort();
                    let _ = backend.await;
                    return Err("IAM shutdown timed out".into());
                }
            }
            result
        }
    }
}

#[tokio::main]
async fn main() -> ResultBox<()> {
    let init = env::args().nth(1).as_deref() == Some("init");
    let home = PathBuf::from(env::var_os("CONSOLE_HOME").unwrap_or_else(|| ".local".into()));
    let port = env::var("PORT")
        .unwrap_or_else(|_| "8443".into())
        .parse::<u16>()?;
    let host = format!("127.0.0.1:{port}");
    let issuer = format!("https://{host}");
    let (iam, store) = store::open(&home, &issuer, init)?;
    let result = async {
        if init {
            return Ok(());
        }
        let cert = CertificateDer::from(fs::read(home.join("cert.der"))?);
        let key = PrivatePkcs8KeyDer::from(fs::read(home.join("key.der"))?);
        let tls = TLS::builder()
            .with_no_client_auth()
            .with_single_cert(vec![cert], key.into())?;
        let listener = TcpListener::bind(&host).await?;
        let internal = TcpListener::bind("127.0.0.1:0").await?;
        let addr = internal.local_addr()?;
        let config = ServerConfig {
            listen: addr,
            issuer: issuer.clone(),
            trusted_proxies: vec![addr.ip()],
            cleanup_interval_seconds: 0,
            requests_per_minute: 2400,
            ..Default::default()
        };
        let modules = RouteModules::STANDARD
            .union(RouteModules::IDENTITY_MANAGEMENT)
            .union(RouteModules::AUTHORIZATION_MANAGEMENT);
        let app = Arc::new(App {
            iam: iam.clone(),
            host,
            http: reqwest::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(18))
                .build()?,
            upstream: format!("http://{addr}").parse()?,
        });
        let routes = Router::new()
            .route("/directory", get(api::users).post(api::create))
            .route("/context", get(api::context))
            .route("/{*path}", any(api::proxy))
            .layer(DefaultBodyLimit::max(8192))
            .layer(middleware::from_fn_with_state(app.clone(), guard))
            .with_state(app);
        let site = Router::new().nest("/api/v1", routes).fallback(assets);
        let base = env::var("BASE").unwrap_or_else(|_| "/".into());
        let router = match base.as_str() {
            "/" => site,
            "/console/" => Router::new().nest("/console", site).route(
                "/console/",
                get(|| async { assets(Method::GET, Uri::from_static("/")).await }),
            ),
            _ => return Err("unsupported BASE".into()),
        };
        let (stop, rx) = oneshot::channel();
        let backend = tokio::spawn(server::serve_on_with_modules(
            internal,
            iam.clone(),
            config,
            ServerOptions {
                client_management: true,
            },
            modules,
            async {
                let _ = rx.await;
            },
        ));
        println!("Console {issuer}{base}");
        let frontend = serve(listener, TlsAcceptor::from(Arc::new(tls)), router);
        supervise(frontend, backend, stop).await
    }
    .await;
    let closed = iam.close();
    let stored = store.close();
    result?;
    closed?;
    stored?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_content_named_chunks_are_immutable() {
        for name in [
            "_netba/c/6a38653ae751.js",
            "_netba/chunks/chunk-6a38653ae751.js",
            "_netba/chunks/chunk-KTO3HG6W.js",
        ] {
            assert!(immutable_chunk(name), "{name}");
        }
        for name in [
            "index.html",
            "scripts/login.js",
            "_netba/netbaui.min.css",
            "_netba/c/main.js",
            "_netba/c/6a38653ae751.css",
            "_netba/c/6a38653ae751.js.map",
            "_netba/c/6a38653ae75.js",
            "_netba/c/6a38653ae7510.js",
            "_netba/c/6a38653ae75g.js",
            "_netba/c/x/6a38653ae751.js",
            "_netba/chunks/chunk-latest.js",
            "_netba/chunks/chunk-KTO3HG60.js",
            "other/_netba/c/6a38653ae751.js",
        ] {
            assert!(!immutable_chunk(name), "{name}");
        }
    }

    #[tokio::test]
    async fn early_iam_exit_terminates_frontend() {
        let (stop, _rx) = oneshot::channel();
        let backend = tokio::spawn(async { Ok(()) });
        let result = timeout(
            Duration::from_secs(1),
            supervise(std::future::pending(), backend, stop),
        )
        .await
        .unwrap();
        assert!(result.unwrap_err().to_string().contains("IAM stopped"));
    }

    #[tokio::test]
    async fn frontend_failure_still_shuts_down_iam() {
        let (stop, rx) = oneshot::channel();
        let backend = tokio::spawn(async move {
            rx.await.unwrap();
            Ok(())
        });
        let result = supervise(async { Err("listener failed".into()) }, backend, stop).await;
        assert_eq!(result.unwrap_err().to_string(), "listener failed");
    }
}
