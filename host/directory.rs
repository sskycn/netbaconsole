//! Read model for a dedicated single-writer catalog. Global IAM has point
//! reads but no account collection. Never use this projection to authorize.
use netbaiam::{
    AuthService, Error,
    identity::{UserId, UserStatus},
    lifecycle::AuditQuery,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Serialize)]
struct Row {
    id: String,
    username: String,
    status: &'static str,
    roles: Vec<String>,
}

#[derive(Default)]
pub struct Directory(BTreeMap<UserId, Row>);

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct Query {
    page: usize,
    size: usize,
    q: String,
    status: String,
    role: String,
    sort: String,
    direction: String,
}

impl Directory {
    pub fn load(iam: &AuthService) -> Result<Self, Error> {
        let mut ids = BTreeSet::new();
        let mut after = None;
        loop {
            let page = iam.query_audit(AuditQuery {
                limit: 512,
                after,
                ..Default::default()
            })?;
            ids.extend(page.events.into_iter().filter_map(|event| event.user_id));
            after = page.next;
            if after.is_none() {
                break;
            }
        }
        let mut this = Self::default();
        for id in ids {
            this.sync(iam, id)?;
        }
        Ok(this)
    }
    pub fn sync(&mut self, iam: &AuthService, id: UserId) -> Result<(), Error> {
        if let Some(user) = iam.get_user(id)? {
            let roles = iam
                .authorization()
                .roles_for_user(id)?
                .into_iter()
                .map(|r| r.id.to_string())
                .collect();
            self.0.insert(
                id,
                Row {
                    id: id.to_string(),
                    username: user.username,
                    status: match user.status {
                        UserStatus::Active => "active",
                        UserStatus::Disabled => "disabled",
                    },
                    roles,
                },
            );
        } else {
            self.0.remove(&id);
        }
        Ok(())
    }
    pub fn page(&self, query: Query, policy: bool) -> Result<Value, Error> {
        let Query {
            page,
            size,
            q,
            status,
            role,
            sort,
            direction,
        } = query;
        if page == 0 || !(1..=100).contains(&size) || q.len() > 128 {
            return Err(Error::InvalidInput);
        }
        if !role.is_empty() && !policy {
            return Err(Error::PermissionDenied);
        }
        let needle = q.to_ascii_lowercase();
        let mut rows: Vec<_> = self
            .0
            .values()
            .filter(|r| {
                (status.is_empty() || r.status == status)
                    && (role.is_empty() || r.roles.contains(&role))
                    && (r.username.contains(&needle) || r.id == needle)
            })
            .collect();
        if sort == "username" {
            rows.sort_by_key(|r| &r.username)
        }
        if direction == "desc" {
            rows.reverse()
        }
        let total = rows.len();
        let rows: Vec<_> = rows
            .into_iter()
            .skip((page - 1).saturating_mul(size))
            .take(size)
            .map(|r| {
                if policy {
                    json!(r)
                } else {
                    json!({"id":r.id,"status":r.status,"username":r.username})
                }
            })
            .collect();
        Ok(json!({"rows":rows,"total":total}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn page_keeps_ids_exact_and_protects_memberships() {
        let id = u64::MAX;
        let mut users = Directory::default();
        users.0.insert(
            UserId::new(id).unwrap(),
            Row {
                id: id.to_string(),
                username: "ada".into(),
                status: "active",
                roles: vec!["1".into()],
            },
        );
        let query = || Query {
            size: 10,
            page: 1,
            q: "AD".into(),
            ..Default::default()
        };
        let page = users.page(query(), false).unwrap();
        assert_eq!(page["rows"][0]["id"], id.to_string());
        assert!(page["rows"][0].get("roles").is_none());
        assert_eq!(
            users.page(
                Query {
                    role: "1".into(),
                    ..query()
                },
                false
            ),
            Err(Error::PermissionDenied)
        );
        assert_eq!(
            users.page(Query { page: 2, ..query() }, true).unwrap()["total"],
            1
        );
    }
}
