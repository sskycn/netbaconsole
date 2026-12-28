#![forbid(unsafe_code)]
mod api;
mod directory;
mod store;
use axum::{
    Router,
    extract::{DefaultBodyLimit, Request, State},
    http::{Method, StatusCode as Status, Uri, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{any, get},
};
use directory::Directory;
use hyper_util::{rt::TokioIo, service::TowerToHyperService};
use netbaiam::{
    AuthService, Error,
    server::{self, RouteModules, ServerConfig, ServerOptions},
};
use std::{
    env, fs,
    path::{Path, PathBuf},
    sync::{Arc, RwLock},
    time::{Duration, Instant},
};
use store::ResultBox;
use tokio::{
    net::TcpListener,
    sync::{Semaphore, oneshot},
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
    directory: RwLock<Directory>,
    host: String,
    upstream: reqwest::Url,
    http: reqwest::Client,
}
impl App {
    fn sync(&self, id: netbaiam::identity::UserId) -> Result<(), Error> {
        self.directory
            .write()
            .map_err(|_| Error::Unavailable)?
            .sync(&self.iam, id)
    }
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
    let cache = if name.starts_with("_netba/chunks/chunk-") && name.ends_with(".js") {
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

async fn serve(listener: TcpListener, tls: TlsAcceptor, router: Router) -> ResultBox<()> {
    let limit = Arc::new(Semaphore::new(96));
    let mut tasks = tokio::task::JoinSet::new();
    loop {
        tokio::select! {
            _=tokio::signal::ctrl_c()=>break,
            Some(_)=tasks.join_next()=>{},
            incoming=listener.accept()=>{
                let (socket,_)=incoming?;
                let Ok(permit)=limit.clone().try_acquire_owned() else {continue};
                let acceptor=tls.clone();
                let service=TowerToHyperService::new(router.clone());
                tasks.spawn(async move {
                    let _permit=permit;
                    if let Ok(Ok(stream))=timeout(Duration::from_secs(5),acceptor.accept(socket)).await {
                        let _=timeout(Duration::from_secs(60),hyper::server::conn::http1::Builder::new().serve_connection(TokioIo::new(stream),service)).await;
                    }
                });
            }
        }
    }
    tasks.shutdown().await;
    Ok(())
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
    if !init {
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
            directory: RwLock::new(Directory::load(&iam)?),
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
        serve(listener, TlsAcceptor::from(Arc::new(tls)), router).await?;
        let _ = stop.send(());
        backend.await??;
    }
    iam.close()?;
    store.close()?;
    Ok(())
}
