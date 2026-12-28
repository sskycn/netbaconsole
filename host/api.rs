use super::{App, directory::Query, store::RIGHTS};
use axum::{
    Json,
    body::Bytes,
    extract::{Path, Query as Params, State},
    http::{HeaderMap, Method, StatusCode as Status, Uri, header},
    response::{IntoResponse, Response},
};
use netbaiam::{Error, identity::UserId};
use serde_json::{Value, json};
use std::sync::Arc;
use zeroize::Zeroizing;

type Reply = Result<Response, Status>;
const COOKIE: &str = "__Host-netba=";

fn session(headers: &HeaderMap) -> Result<Zeroizing<String>, Status> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|h| h.to_str().ok())
        .flat_map(|v| v.split(';'))
        .find_map(|item| item.trim().strip_prefix(COOKIE))
        .filter(|s| !s.is_empty() && s.len() < 2048)
        .map(|s| Zeroizing::new(s.to_owned()))
        .ok_or(Status::UNAUTHORIZED)
}

fn status(e: Error) -> Status {
    match e {
        Error::PermissionDenied => Status::FORBIDDEN,
        Error::AuthenticationFailed => Status::UNAUTHORIZED,
        Error::InvalidInput => Status::BAD_REQUEST,
        Error::UsernameTaken => Status::CONFLICT,
        Error::UserNotFound => Status::NOT_FOUND,
        Error::OutcomeUnknown => Status::INTERNAL_SERVER_ERROR,
        _ => Status::SERVICE_UNAVAILABLE,
    }
}
async fn blocking(
    f: impl FnOnce() -> Result<Value, Error> + Send + 'static,
) -> Result<Value, Status> {
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|_| Status::INTERNAL_SERVER_ERROR)?
        .map_err(status)
}

pub async fn users(
    State(app): State<Arc<App>>,
    headers: HeaderMap,
    Params(query): Params<Query>,
) -> Reply {
    let token = session(&headers)?;
    let result = blocking(move || {
        let az = app.iam.authorization();
        let user = az.check_primary_access(&token, RIGHTS[0])?;
        let policy = az.has_permission(user.user().id, RIGHTS[3])?;
        app.directory
            .read()
            .map_err(|_| Error::Unavailable)?
            .page(query, policy)
    })
    .await?;
    Ok(Json(result).into_response())
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NewAccount {
    username: String,
    password: String,
}

pub async fn create(
    State(app): State<Arc<App>>,
    headers: HeaderMap,
    Json(input): Json<NewAccount>,
) -> Reply {
    let token = session(&headers)?;
    let value = blocking(move || {
        let password = Zeroizing::new(input.password);
        app.iam
            .authorization()
            .check_primary_access(&token, RIGHTS[1])?;
        let user = app.iam.create_user(&input.username, &password)?;
        app.sync(user.id)?;
        Ok(json!({"id":user.id.to_string(),"username":user.username,"status":"active"}))
    })
    .await?;
    Ok((Status::CREATED, Json(value)).into_response())
}

pub async fn context(State(app): State<Arc<App>>, headers: HeaderMap) -> Reply {
    let token = session(&headers)?;
    let value = blocking(move || {
        let session = app.iam.validate_primary_access_token(&token)?;
        let user = session.user();
        let az = app.iam.authorization();
        let mut rights = Vec::new();
        for name in RIGHTS {
            if az.has_permission(user.id, name)? {
                rights.push(name)
            }
        }
        let roles: Vec<_> = az
            .roles_for_user(user.id)?
            .into_iter()
            .map(|r| r.name)
            .collect();
        Ok(json!({"id":user.id.to_string(),"username":user.username,"roles":roles,"rights":rights}))
    })
    .await?;
    Ok(Json(value).into_response())
}

// Deliberately exclude registration, refresh, secrets and protocol flows.
fn allowed(method: &str, path: &str) -> bool {
    let parts: Vec<_> = path.split('/').collect();
    let id = |s: &str| s.parse::<UserId>().is_ok();
    match (method, parts.as_slice()) {
        (
            "POST",
            ["authentication", "login"] | ["sessions", "logout"] | ["credentials", "password"],
        ) => true,
        ("GET" | "POST", ["roles" | "permissions" | "clients"]) => true,
        ("GET" | "PATCH", ["identities" | "roles", n]) => id(n),
        ("GET" | "PUT" | "DELETE", ["clients", n] | ["identities", n, "profile"]) => id(n),
        ("POST", ["identities", n, "activate" | "deactivate"]) => id(n),
        ("GET", ["identities", n, "roles"] | ["roles", n, "permissions"]) => id(n),
        ("PUT" | "DELETE", ["identities", n, "roles", m] | ["roles", n, "permissions", m]) => {
            id(n) && id(m)
        }
        _ => false,
    }
}

pub async fn proxy(
    State(app): State<Arc<App>>,
    Path(path): Path<String>,
    uri: Uri,
    method: Method,
    headers: HeaderMap,
    body: Bytes,
) -> Reply {
    if !allowed(method.as_str(), &path) {
        return Err(Status::NOT_FOUND);
    }
    let login = path == "authentication/login";
    let target = if path.starts_with("clients") {
        format!("/{path}")
    } else {
        format!("/api/v1/{path}")
    };
    let mut url = app
        .upstream
        .join(&target)
        .map_err(|_| Status::BAD_REQUEST)?;
    url.set_query(uri.query());
    let mut request = app
        .http
        .request(method.clone(), url)
        .header(header::HOST, &app.host)
        .header("x-forwarded-proto", "https");
    if !login {
        request = request.bearer_auth(session(&headers)?.as_str());
    }
    if !body.is_empty() {
        if path == "clients" && method == Method::POST {
            let data: Value = serde_json::from_slice(&body).map_err(|_| Status::BAD_REQUEST)?;
            if data["token_endpoint_auth_method"] != "none" {
                return Err(Status::BAD_REQUEST);
            }
        }
        request = request
            .header(header::CONTENT_TYPE, "application/json")
            .body(body);
    }
    let upstream = request.send().await.map_err(|_| Status::BAD_GATEWAY)?;
    let code = upstream.status();
    let bytes = upstream.bytes().await.map_err(|_| Status::BAD_GATEWAY)?;
    if !code.is_success() {
        let error = serde_json::from_slice::<Value>(&bytes)
            .ok()
            .and_then(|v| v["error"].as_str().map(str::to_owned));
        return Ok((code, Json(json!({"error":error}))).into_response());
    }
    if login {
        let data: Value = serde_json::from_slice(&bytes).map_err(|_| Status::BAD_GATEWAY)?;
        let access = data["access_token"].as_str().ok_or(Status::BAD_GATEWAY)?;
        let cookie = format!("{COOKIE}{access}; Path=/; Secure; HttpOnly; SameSite=Strict");
        return Ok(([(header::SET_COOKIE, cookie)], Json(data["user"].clone())).into_response());
    }
    if path == "sessions/logout" || path == "credentials/password" {
        return Ok((
            code,
            [(
                header::SET_COOKIE,
                format!("{COOKIE}; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict"),
            )],
        )
            .into_response());
    }
    if method != Method::GET
        && let Some(rest) = path.strip_prefix("identities/")
    {
        let id = rest
            .split('/')
            .next()
            .ok_or(Status::BAD_REQUEST)?
            .parse()
            .map_err(status)?;
        blocking(move || {
            app.sync(id)?;
            Ok(Value::Null)
        })
        .await?;
    }
    Ok((code, [(header::CONTENT_TYPE, "application/json")], bytes).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_supported_operations() {
        assert!(allowed("PATCH", "identities/42"));
        assert!(allowed("PUT", "roles/3/permissions/1"));
        assert!(!allowed("POST", "identities/register"));
        assert!(!allowed("POST", "clients/1/secret"));
        assert!(!allowed("POST", "sessions/refresh"));
    }
}
