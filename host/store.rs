use netbaiam::{
    AuthService, Config, Error, SystemClock,
    database::{NetbaDbStore, SnowflakeId, SnowflakeIdGenerator},
    oauth::{OAuthConfig, SigningKey},
};
use std::{
    fs,
    io::{self, Write},
    path::Path,
    sync::{Arc, Mutex},
};
use zeroize::Zeroizing;

pub const RIGHTS: [&str; 5] = [
    "iam.identities.read",
    "iam.identities.manage",
    "iam.identities.disable",
    "iam.authorization.manage",
    "oauth.clients.manage",
];
pub type ResultBox<T> = Result<T, Box<dyn std::error::Error + Send + Sync>>;

// Single local catalog only. Reserve a new block durably before handing
// out IDs. A restart skips unused IDs. No clock or distributed workers.
fn ids(home: &Path, init: bool) -> ResultBox<Arc<dyn SnowflakeIdGenerator>> {
    let path = home.join("high-water");
    let start = if init {
        1_u64
    } else {
        fs::read_to_string(&path)?.parse()?
    };
    let lock = fs::File::options()
        .write(true)
        .create(true)
        .truncate(false)
        .open(home.join("owner"))?;
    lock.try_lock()?;
    let state = Mutex::new((start, start));
    Ok(Arc::new(move || {
        let _owner = &lock;
        let mut state = state.lock().map_err(|_| Error::Unavailable)?;
        if state.0 == state.1 {
            let end = state.0.checked_add(65536).ok_or(Error::Unavailable)?;
            let reserve = || -> io::Result<()> {
                let tmp = path.with_extension("next");
                let mut file = fs::File::create(&tmp)?;
                write!(file, "{end}")?;
                file.sync_all()?;
                fs::rename(tmp, &path)?;
                fs::File::open(path.parent().ok_or(io::ErrorKind::InvalidInput)?)?.sync_all()
            };
            reserve().map_err(|_| Error::Storage)?;
            state.1 = end;
        }
        let id = state.0;
        state.0 += 1;
        SnowflakeId::new(id).ok_or(Error::Unavailable)
    }))
}

pub fn open(
    home: &Path,
    issuer: &str,
    init: bool,
) -> ResultBox<(Arc<AuthService>, Arc<NetbaDbStore>)> {
    let config = Config::default();
    let root = home.join("iam");
    let generator = ids(home, init)?;
    let store = Arc::new(if init {
        NetbaDbStore::create(root, config.database_queue_capacity, generator)?
    } else {
        NetbaDbStore::open(root, config.database_queue_capacity, generator)?
    });
    let service = Arc::new(AuthService::with_store(store.clone(), config, SystemClock)?);
    if init {
        let mut line = Zeroizing::new(String::new());
        io::stdin().read_line(&mut line)?;
        let admin = service.bootstrap_admin("admin", line.trim_end_matches(['\r', '\n']))?;
        let az = service.authorization();
        let role = az.create_role("administrators")?;
        for name in RIGHTS {
            az.grant_permission(role.id, az.create_permission(name)?.id)?;
        }
        az.assign_role(admin.id, role.id)?;
        let key = Zeroizing::new(fs::read(home.join("signing.der"))?);
        service
            .oauth(OAuthConfig::new(issuer))?
            .rotate_signing_key(SigningKey::from_pkcs8(&key)?)?;
    }
    Ok((service, store))
}
