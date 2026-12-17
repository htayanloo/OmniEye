#![forbid(unsafe_code)]
mod accounts;
mod adjustments;
mod alerts;
mod archive;
mod building;
mod dashboard;
mod desks;
mod directory;
mod discovery;
mod enrollment;
mod mjpeg;
mod panel;
mod permissions;
mod preview;
mod reports;
mod resources;
mod rtsp;
mod sessions;
mod shifts;
mod webcam;
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, Request, State},
    http::StatusCode as Code,
    middleware::{self, Next},
    response::Response,
    routing::{get, post},
};
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, types::Json as DbJson};
use std::{process::Stdio, sync::Arc, time::Duration};
use std::{sync::Mutex, time::Instant};
use subtle::ConstantTimeEq;
use tokio::{process::Command, sync::Semaphore, time::timeout};
use tower_http::services::ServeDir;
use url::Url;

#[derive(Clone)]
struct App {
    db: PgPool,
    slots: Arc<Semaphore>,
    preview_limit: usize,
    webcam: webcam::Pool,
    enrollment: Arc<tokio::sync::Notify>,
    changes: tokio::sync::broadcast::Sender<i32>,
    previews: preview::Pool,
    admin: Arc<String>,
    camera_key: Arc<aes_gcm::Aes256Gcm>,
    sessions: Arc<Mutex<sessions::Sessions>>,
}
#[derive(Serialize, Deserialize)]
struct Zone {
    name: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}
#[derive(Serialize, Deserialize)]
struct Desk {
    id: String,
    #[serde(flatten)]
    area: Zone,
}
fn enabled_by_default() -> bool {
    true
}

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum CameraKind {
    #[default]
    Rtsp,
    Webcam,
}

#[derive(Serialize, Deserialize, Clone, Copy)]
#[serde(default)]
struct Engines {
    faces: bool,
    people: bool,
    objects: bool,
    desks: bool,
    attendance: bool,
    archive: bool,
}

impl Default for Engines {
    fn default() -> Self {
        Self {
            faces: true,
            people: true,
            objects: true,
            desks: true,
            attendance: true,
            archive: true,
        }
    }
}

#[derive(Serialize, Deserialize)]
struct Camera {
    #[serde(default)]
    engines: Engines,
    #[serde(default)]
    kind: CameraKind,
    #[serde(default = "enabled_by_default")]
    enabled: bool,
    name: String,
    stream: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    username: String,
    role: String,
    image: String,
    zones: Vec<Zone>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    desks: Vec<Desk>,
}
#[derive(Serialize)]
struct Record {
    id: i32,
    revision: i32,
    #[serde(flatten)]
    camera: Camera,
}
type Result<T> = std::result::Result<T, Code>;

fn host(stream: &str) -> Result<String> {
    let url = Url::parse(stream).map_err(|_| Code::BAD_REQUEST)?;
    if !matches!(url.scheme(), "rtsp" | "rtsps")
        || stream.len() > 1024
        || url.query().is_some_and(|query| {
            !query.split('&').all(|field| {
                field.split_once('=').is_some_and(|(key, value)| {
                    matches!(key, "channel" | "subtype")
                        && !value.is_empty()
                        && value.bytes().all(|b| b.is_ascii_digit())
                })
            })
        })
        || stream.contains(['@', '#', '\\'])
        || stream.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err(Code::BAD_REQUEST);
    }
    url.host_str().map(str::to_owned).ok_or(Code::BAD_REQUEST)
}
fn valid_name(s: &str) -> bool {
    !s.trim().is_empty() && s.len() <= 256
}
impl Camera {
    fn validate(&self) -> Result<()> {
        match self.kind {
            CameraKind::Rtsp => {
                host(&self.stream)?;
            }
            CameraKind::Webcam if !self.stream.is_empty() => return Err(Code::BAD_REQUEST),
            CameraKind::Webcam => {}
        }
        if !valid_name(&self.name)
            || !matches!(self.role.as_str(), "ورود" | "خروج" | "حضور")
            || (!self.image.is_empty() && !self.image.starts_with("data:image/jpeg;base64,"))
            || self.zones.len() > 128
            || self.desks.len() > 128
            || (!self.desks.is_empty() && matches!(self.kind, CameraKind::Webcam))
            || self.desks.iter().enumerate().any(|(i, desk)| {
                desk.id.len() != 32
                    || !desk.id.bytes().all(|b| b.is_ascii_hexdigit())
                    || self.desks[..i].iter().any(|other| {
                        other.id == desk.id
                            || other
                                .area
                                .name
                                .trim()
                                .eq_ignore_ascii_case(desk.area.name.trim())
                    })
            })
            || self
                .zones
                .iter()
                .chain(self.desks.iter().map(|d| &d.area))
                .any(|z| {
                    !valid_name(&z.name)
                        || z.x < 0.
                        || z.y < 0.
                        || z.width < 0.005
                        || z.height < 0.005
                        || z.x + z.width > 1.
                        || z.y + z.height > 1.
                })
        {
            return Err(Code::BAD_REQUEST);
        }
        Ok(())
    }
}
fn db_error(err: sqlx::Error) -> Code {
    match err {
        sqlx::Error::RowNotFound => Code::CONFLICT,
        sqlx::Error::Database(e) if e.is_unique_violation() || e.is_foreign_key_violation() => {
            Code::CONFLICT
        }
        _ => Code::SERVICE_UNAVAILABLE,
    }
}
async fn health(State(s): State<App>) -> Result<Code> {
    sqlx::query("SELECT 1")
        .execute(&s.db)
        .await
        .map_err(db_error)?;
    Ok(Code::OK)
}
type EventRow = (i64, String, i32, String, String, String, String, f64);

async fn events(State(s): State<App>) -> Result<Json<Vec<EventRow>>> {
    sqlx::query_as(
        r#"SELECT e.id, to_char(e.observed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                p.id, p.name, e.camera_name, e.role, e.zone, e.similarity
         FROM attendance_events e JOIN people p ON p.id=e.person_id
         ORDER BY e.id DESC LIMIT 100"#,
    )
    .fetch_all(&s.db)
    .await
    .map(Json)
    .map_err(db_error)
}

async fn list(State(s): State<App>) -> Result<Json<Vec<Record>>> {
    camera_rows(&s.db, "SELECT id,revision,data FROM cameras ORDER BY id").await
}
async fn summaries(State(s): State<App>) -> Result<Json<Vec<Record>>> {
    camera_rows(
        &s.db,
        "SELECT id,revision,jsonb_set(data,'{image}',to_jsonb(''::text)) FROM cameras ORDER BY id",
    )
    .await
}
async fn camera_rows(db: &PgPool, sql: &'static str) -> Result<Json<Vec<Record>>> {
    let rows = sqlx::query_as::<_, (i32, i32, DbJson<Camera>)>(sql)
        .fetch_all(db)
        .await
        .map_err(db_error)?;
    Ok(Json(
        rows.into_iter()
            .map(|(id, revision, c)| Record {
                id,
                revision,
                camera: c.0,
            })
            .collect(),
    ))
}
async fn detail(
    State(s): State<App>,
    Path((id, revision)): Path<(i32, i32)>,
) -> Result<Json<Record>> {
    let camera: DbJson<Camera> =
        sqlx::query_scalar("SELECT data FROM cameras WHERE id=$1 AND revision=$2")
            .bind(id)
            .bind(revision)
            .fetch_one(&s.db)
            .await
            .map_err(db_error)?;
    Ok(Json(Record {
        id,
        revision,
        camera: camera.0,
    }))
}
async fn toggle_camera(
    State(s): State<App>,
    Path((id, rev)): Path<(i32, i32)>,
    Json(enabled): Json<bool>,
) -> Result<Json<i32>> {
    let revision=sqlx::query_scalar("UPDATE cameras SET data=jsonb_set(data,'{enabled}',to_jsonb($3::boolean)),revision=revision+1 WHERE id=$1 AND revision=$2 RETURNING revision")
 .bind(id).bind(rev).bind(enabled).fetch_one(&s.db).await.map_err(db_error)?;
    let _ = s.changes.send(id);
    Ok(Json(revision))
}
async fn create(State(s): State<App>, Json(input): Json<rtsp::Input>) -> Result<Json<Record>> {
    let c = input.camera;
    c.validate()?;
    let secret = rtsp::prepare(&s, &c, input.password.as_deref(), None).await?;
    let id =
        sqlx::query_scalar("INSERT INTO cameras(data,camera_secret) VALUES ($1,$2) RETURNING id")
            .bind(DbJson(&c))
            .bind(secret)
            .fetch_one(&s.db)
            .await
            .map_err(db_error)?;
    Ok(Json(Record {
        id,
        revision: 1,
        camera: c,
    }))
}
#[derive(Deserialize)]
struct EngineUpdate {
    id: i32,
    revision: i32,
    engines: Engines,
}

async fn update_engines(
    State(s): State<App>,
    Json(mut updates): Json<Vec<EngineUpdate>>,
) -> Result<Code> {
    updates.sort_by_key(|u| u.id);
    if updates.is_empty() || updates.windows(2).any(|p| p[0].id == p[1].id) {
        return Err(Code::BAD_REQUEST);
    }
    let mut tx = s.db.begin().await.map_err(db_error)?;
    for item in &updates {
        let changed = sqlx::query(
            "UPDATE cameras SET data=jsonb_set(data,'{engines}',$3::jsonb),revision=revision+1
             WHERE id=$1 AND revision=$2 AND coalesce(data->>'kind','rtsp')='rtsp'",
        )
        .bind(item.id)
        .bind(item.revision)
        .bind(DbJson(item.engines))
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
        if changed.rows_affected() != 1 {
            return Err(Code::CONFLICT);
        }
    }
    tx.commit().await.map_err(db_error)?;
    for item in updates {
        let _ = s.changes.send(item.id);
    }
    Ok(Code::NO_CONTENT)
}

async fn update(
    State(s): State<App>,
    Path((id, rev)): Path<(i32, i32)>,
    Json(input): Json<rtsp::Input>,
) -> Result<Json<Record>> {
    let c = input.camera;
    c.validate()?;
    let secret = rtsp::prepare(&s, &c, input.password.as_deref(), Some((id, rev))).await?;
    let revision=sqlx::query_scalar("UPDATE cameras SET data=$1,camera_secret=$4,revision=revision+1 WHERE id=$2 AND revision=$3 RETURNING revision")
        .bind(DbJson(&c)).bind(id).bind(rev).bind(secret).fetch_one(&s.db).await.map_err(db_error)?;
    let _ = s.changes.send(id);
    Ok(Json(Record {
        id,
        revision,
        camera: c,
    }))
}
async fn remove(State(s): State<App>, Path((id, rev)): Path<(i32, i32)>) -> Result<Code> {
    let result = sqlx::query("DELETE FROM cameras WHERE id=$1 AND revision=$2")
        .bind(id)
        .bind(rev)
        .execute(&s.db)
        .await
        .map_err(db_error)?;
    if result.rows_affected() == 0 {
        return Err(Code::CONFLICT);
    }
    let _ = s.changes.send(id);
    Ok(Code::NO_CONTENT)
}

#[derive(Deserialize)]
struct Probe {
    stream: String,
}
// Preserve previously permitted cameras once. Subsequent changes belong to the admin.
async fn migrate_enabled(db: &PgPool) -> std::result::Result<(), sqlx::Error> {
    let legacy = std::env::var("LEGACY_CAMERA_HOSTS").unwrap_or_default();
    let rows = sqlx::query_as::<_, (i32, i32, String)>(
        "SELECT id,revision,data->>'stream' FROM cameras WHERE NOT (data ? 'enabled')",
    )
    .fetch_all(db)
    .await?;
    for (id, revision, stream) in rows {
        let enabled = host(&stream).is_ok_and(|name| {
            legacy
                .split(',')
                .any(|h| h.trim().eq_ignore_ascii_case(&name))
        });
        sqlx::query("UPDATE cameras SET data=jsonb_set(data,'{enabled}',to_jsonb($1::boolean)) WHERE id=$2 AND revision=$3 AND NOT (data ? 'enabled')")
            .bind(enabled).bind(id).bind(revision).execute(db).await?;
    }
    Ok(())
}

struct Permit {
    id: i32,
    changes: tokio::sync::broadcast::Receiver<i32>,
}

impl Permit {
    async fn revoked(&mut self) {
        while let Ok(changed) = self.changes.recv().await {
            if changed == self.id {
                break;
            }
        }
    }
}

async fn source(s: &App, stream: &str) -> Result<(Command, Permit)> {
    host(stream)?;
    let changes = s.changes.subscribe();
    let (id,user,secret):(i32,String,Option<Vec<u8>>)=sqlx::query_as(
        "SELECT id,coalesce(data->>'username',''),camera_secret FROM cameras WHERE data->>'stream'=$1 AND data->>'enabled'='true' AND coalesce(data->>'kind','rtsp')='rtsp'",
    )
    .bind(stream)
    .fetch_optional(&s.db)
    .await
    .map_err(db_error)?
    .ok_or(Code::FORBIDDEN)?;

    let password = secret
        .as_deref()
        .map(|bytes| rtsp::open(&s.camera_key, stream, bytes))
        .transpose()?;
    let cmd = rtsp::command(stream, &user, password.as_deref(), false)?;
    Ok((cmd, Permit { id, changes }))
}
async fn snapshot(
    State(s): State<App>,
    Json(p): Json<Probe>,
) -> Result<([(&'static str, &'static str); 1], Vec<u8>)> {
    let (mut cmd, mut permit) = source(&s, &p.stream).await?;
    // Reuse a healthy full-resolution preview before launching another decoder.
    // Wait for its next JPEG so a confirmation cannot reuse the previous sample.
    let slot = if s.previews.latest(&p.stream).is_ok() {
        None
    } else {
        s.slots.try_acquire().ok()
    };
    let Some(_permit) = slot else {
        let bytes = tokio::select! {
            biased;
            _ = permit.revoked() => return Err(Code::FORBIDDEN),
            frame = s.previews.next_existing(&p.stream) => frame?,
        };
        return Ok(([("content-type", "image/jpeg")], bytes.to_vec()));
    };
    rtsp::single_frame(&mut cmd);
    let output = tokio::select! {
        biased;
        _ = permit.revoked() => return Err(Code::FORBIDDEN),
        result = timeout(Duration::from_secs(10), cmd.output()) => result,
    }
    .map_err(|_| Code::GATEWAY_TIMEOUT)?
    .map_err(|_| Code::BAD_GATEWAY)?;
    if !output.status.success() || !output.stdout.starts_with(&[255, 216]) {
        return Err(Code::BAD_GATEWAY);
    }
    Ok(([("content-type", "image/jpeg")], output.stdout))
}
fn token(headers: &axum::http::HeaderMap) -> Option<&str> {
    sessions::cookie(headers.get("cookie")?.to_str().ok()?)
}
async fn login(
    State(s): State<App>,
    headers: axum::http::HeaderMap,
    Json(key): Json<String>,
) -> Result<([(&'static str, String); 1], Code)> {
    let actor = accounts::authenticate(&s, &key).await?;
    let mut sessions = s.sessions.lock().map_err(|_| Code::INTERNAL_SERVER_ERROR)?;
    if let Some(old) = token(&headers) {
        sessions.revoke(old);
    }
    let value = sessions
        .issue(Instant::now(), actor)
        .map_err(|_| Code::INTERNAL_SERVER_ERROR)?;
    Ok((
        [(
            "set-cookie",
            format!(
                "omnieye_session={value}; HttpOnly; SameSite=Strict; Path=/api; Max-Age={}",
                sessions::TTL
            ),
        )],
        Code::NO_CONTENT,
    ))
}
async fn logout(
    State(s): State<App>,
    headers: axum::http::HeaderMap,
) -> Result<([(&'static str, &'static str); 1], Code)> {
    if let Some(value) = token(&headers) {
        s.sessions
            .lock()
            .map_err(|_| Code::INTERNAL_SERVER_ERROR)?
            .revoke(value);
    }
    Ok((
        [(
            "set-cookie",
            "omnieye_session=; HttpOnly; SameSite=Strict; Path=/api; Max-Age=0",
        )],
        Code::NO_CONTENT,
    ))
}
async fn guard_panel(req: Request, next: Next) -> Result<Response> {
    let host = req
        .headers()
        .get("host")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if !panel::allowed(host, &std::env::var("PANEL_HOSTS").unwrap_or_default())
        || (req.uri().path().starts_with("/api/") && !req.headers().contains_key("x-omnieye"))
    {
        return Err(Code::FORBIDDEN);
    }
    let mut response = next.run(req).await;
    response
        .headers_mut()
        .insert("cache-control", "no-store".parse().unwrap());
    response
        .headers_mut()
        .insert("x-frame-options", "DENY".parse().unwrap());
    Ok(response)
}
#[tokio::main]
async fn main() -> std::result::Result<(), Box<dyn std::error::Error>> {
    let db = PgPool::connect(&std::env::var("DATABASE_URL")?).await?;
    sqlx::raw_sql("CREATE TABLE IF NOT EXISTS cameras(id SERIAL PRIMARY KEY,revision INTEGER NOT NULL DEFAULT 1,data JSONB NOT NULL);
 ALTER TABLE cameras ADD COLUMN IF NOT EXISTS camera_secret BYTEA;
 CREATE UNIQUE INDEX IF NOT EXISTS cameras_rtsp_stream ON cameras ((data->>'stream')) WHERE coalesce(data->>'kind','rtsp')='rtsp';
 DROP INDEX IF EXISTS cameras_stream;").execute(&db).await?;
    migrate_enabled(&db).await?;
    sqlx::raw_sql(include_str!("001_directory.sql"))
        .execute(&db)
        .await?;
    sqlx::raw_sql(include_str!("002_events.sql"))
        .execute(&db)
        .await?;
    sqlx::raw_sql(include_str!("003_photo_feedback.sql"))
        .execute(&db)
        .await?;
    sqlx::raw_sql(include_str!("004_shifts.sql"))
        .execute(&db)
        .await?;
    sqlx::raw_sql(include_str!("005_adjustments.sql"))
        .execute(&db)
        .await?;
    sqlx::raw_sql(include_str!("006_accounts.sql"))
        .execute(&db)
        .await?;
    sqlx::raw_sql(include_str!("007_alerts.sql"))
        .execute(&db)
        .await?;
    sqlx::raw_sql(include_str!("008_archive.sql"))
        .execute(&db)
        .await?;
    sqlx::raw_sql(include_str!("009_desks.sql"))
        .execute(&db)
        .await?;
    sqlx::raw_sql(include_str!("010_building.sql"))
        .execute(&db)
        .await?;
    tokio::spawn(archive::cleanup(db.clone()));
    let admin = std::env::var("ADMIN_KEY")?;
    if admin.len() != 64 || !admin.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("invalid ADMIN_KEY".into());
    }
    let parallelism = std::thread::available_parallelism().map_or(1, usize::from);
    let limit = match std::env::var("PREVIEW_LIMIT").as_deref() {
        Ok("auto") | Err(_) => (parallelism / 2).clamp(1, 16),
        Ok(value) => value.parse::<usize>()?,
    };
    if !(1..=32).contains(&limit) {
        return Err("PREVIEW_LIMIT must be auto or 1..32".into());
    }
    let state = App {
        previews: Default::default(),
        db,
        slots: Arc::new(Semaphore::new(limit)),
        preview_limit: limit,
        webcam: Default::default(),
        enrollment: enrollment::start(),
        changes: tokio::sync::broadcast::channel(64).0,
        camera_key: Arc::new(rtsp::key(&std::env::var("CAMERA_KEY")?).ok_or("invalid CAMERA_KEY")?),
        admin: Arc::new(admin),
        sessions: Default::default(),
    };
    let protected = Router::new()
        .merge(accounts::routes())
        .merge(archive::routes())
        .merge(building::routes())
        .route("/api/alerts", get(alerts::list))
        .route("/api/desks", get(desks::list))
        .route("/api/resources", get(resources::list))
        .route("/api/cameras/engines", post(update_engines))
        .merge(directory::routes())
        .merge(dashboard::routes())
        .merge(adjustments::routes())
        .merge(shifts::routes())
        .route("/api/events", get(events))
        .route("/api/reports", post(reports::report))
        .route("/api/cameras", get(list).post(create))
        .route("/api/cameras/summary", get(summaries))
        .route(
            "/api/cameras/{id}/{revision}",
            get(detail).put(update).patch(toggle_camera).delete(remove),
        )
        .route("/api/rtsp/discover", post(discovery::lookup))
        .route("/api/rtsp/check", post(rtsp::check))
        .route("/api/snapshot", post(snapshot))
        .route("/api/webcam/test", post(webcam::inspect))
        .route("/api/webcam/pose", post(webcam::pose))
        .route("/api/preview", post(preview::frame))
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            accounts::authorize,
        ));
    let app = Router::new()
        .merge(protected)
        .route("/health", get(health))
        .route(
            "/api/session",
            post(login).delete(logout).layer(DefaultBodyLimit::max(256)),
        )
        .fallback_service(ServeDir::new("public"))
        .layer(DefaultBodyLimit::max(3 * 1024 * 1024))
        .layer(middleware::from_fn(guard_panel))
        .with_state(state);
    axum::serve(tokio::net::TcpListener::bind("0.0.0.0:8080").await?, app).await?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn webcam_does_not_accept_network_sources() {
        let mut camera = Camera {
            engines: Engines::default(),
            kind: CameraKind::Webcam,
            name: "local".into(),
            enabled: true,
            stream: String::new(),
            username: String::new(),
            role: "حضور".into(),
            image: String::new(),
            zones: vec![],
            desks: vec![],
        };
        assert!(camera.validate().is_ok());
        camera.stream = "rtsp://host/live".into();
        assert!(camera.validate().is_err());
        camera.kind = CameraKind::default();
        assert!(camera.validate().is_ok());
        camera.stream.clear();
        assert!(camera.validate().is_err());
    }
    #[test]
    fn stream_addresses() {
        assert_eq!(
            host("rtsp://192.168.1.20:554/live").unwrap(),
            "192.168.1.20"
        );
        for bad in [
            "file:///tmp/test",
            "rtsp://u:p@camera",
            "rtsp://host/test?key=abc",
            "rtsp://",
        ] {
            assert!(host(bad).is_err())
        }
    }
}
