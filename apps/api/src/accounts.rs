use super::*;
use axum::Extension;

pub(super) fn routes() -> Router<App> {
    Router::new()
        .route("/api/me", get(me))
        .route("/api/users", get(users).post(create))
        .route("/api/users/{id}/{revision}", axum::routing::put(edit))
        .route("/api/activity", get(activity))
}
#[derive(Clone, Serialize)]
pub(super) struct Identity {
    id: i32,
    name: String,
    pub(super) role: String,
}
fn owner() -> Identity {
    Identity {
        id: 0,
        name: "مدیر اصلی".into(),
        role: "admin".into(),
    }
}
async fn me(Extension(user): Extension<Identity>) -> Json<Identity> {
    Json(user)
}

pub(super) async fn authenticate(s: &App, key: &str) -> Result<(i32, i32)> {
    let (id, rev, name): (i32, i32, String) = if bool::from(
        s.admin.as_bytes().ct_eq(key.as_bytes()),
    ) {
        (0, 0, owner().name)
    } else {
        if key.len() != 64 || !key.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(Code::UNAUTHORIZED);
        }
        sqlx::query_as("SELECT id,revision,name FROM panel_users WHERE enabled AND key_hash=sha256(convert_to($1,'UTF8'))")
 .bind(key).fetch_optional(&s.db).await.map_err(db_error)?.ok_or(Code::UNAUTHORIZED)?
    };
    sqlx::query("INSERT INTO panel_activity(actor_id,actor,method,path,status) VALUES($1,$2,'POST','/api/session',204)").bind(id).bind(name).execute(&s.db).await.map_err(db_error)?;
    Ok((id, rev))
}

pub(super) async fn authorize(
    State(s): State<App>,
    mut req: Request,
    next: Next,
) -> Result<Response> {
    let value = token(req.headers()).ok_or(Code::UNAUTHORIZED)?;
    let (id, rev) = s
        .sessions
        .lock()
        .map_err(|_| Code::INTERNAL_SERVER_ERROR)?
        .actor(value, Instant::now())
        .ok_or(Code::UNAUTHORIZED)?;
    let user = if id == 0 {
        owner()
    } else {
        let (name, role) = sqlx::query_as(
            "SELECT name,role FROM panel_users WHERE id=$1 AND revision=$2 AND enabled",
        )
        .bind(id)
        .bind(rev)
        .fetch_optional(&s.db)
        .await
        .map_err(db_error)?
        .ok_or(Code::UNAUTHORIZED)?;
        Identity { id, name, role }
    };
    let method = req.method().as_str();
    let path = req.uri().path();
    let allowed = crate::permissions::allows(&user.role, method, path);
    let log = if !allowed || crate::permissions::mutation(method, path) {
        // Keep only route names and numeric identifiers. Never store bodies or query strings.
        let route = req
            .extensions()
            .get::<axum::extract::MatchedPath>()
            .ok_or(Code::INTERNAL_SERVER_ERROR)?
            .as_str();
        let safe = route
            .split('/')
            .zip(path.split('/'))
            .map(|(pattern, part)| {
                if pattern.starts_with('{')
                    && part.len() <= 10
                    && part.bytes().all(|b| b.is_ascii_digit())
                {
                    part
                } else {
                    pattern
                }
            })
            .collect::<Vec<_>>()
            .join("/");
        Some(sqlx::query_scalar::<_,i64>("INSERT INTO panel_activity(actor_id,actor,method,path) VALUES($1,$2,$3,$4) RETURNING id").bind(id).bind(&user.name).bind(method).bind(safe).fetch_one(&s.db).await.map_err(db_error)?)
    } else {
        None
    };
    req.extensions_mut().insert(user);
    let response = if allowed {
        next.run(req).await
    } else {
        axum::response::IntoResponse::into_response(Code::FORBIDDEN)
    };
    if let Some(log) = log {
        if sqlx::query("UPDATE panel_activity SET status=$2 WHERE id=$1")
            .bind(log)
            .bind(i32::from(response.status().as_u16()))
            .execute(&s.db)
            .await
            .is_err()
        {
            eprintln!("activity status unavailable: {log}");
        }
    }
    Ok(response)
}
type UserRow = (i32, String, String, bool, i32);
async fn users(State(s): State<App>) -> Result<Json<Vec<UserRow>>> {
    sqlx::query_as("SELECT id,name,role,enabled,revision FROM panel_users ORDER BY id DESC")
        .fetch_all(&s.db)
        .await
        .map(Json)
        .map_err(db_error)
}
#[derive(Deserialize)]
struct NewUser {
    name: String,
    role: String,
}
fn role(r: &str) -> Result<&str> {
    if matches!(r, "admin" | "attendance" | "viewer") {
        Ok(r)
    } else {
        Err(Code::BAD_REQUEST)
    }
}
async fn create(State(s): State<App>, Json(data): Json<NewUser>) -> Result<Json<String>> {
    let name = data.name.trim();
    if !valid_name(name) || name == owner().name || name.chars().any(char::is_control) {
        return Err(Code::BAD_REQUEST);
    }
    let key = sessions::random_key().map_err(|_| Code::INTERNAL_SERVER_ERROR)?;
    sqlx::query(
        "INSERT INTO panel_users(name,role,key_hash) VALUES($1,$2,sha256(convert_to($3,'UTF8')))",
    )
    .bind(name)
    .bind(role(&data.role)?)
    .bind(&key)
    .execute(&s.db)
    .await
    .map_err(db_error)?;
    Ok(Json(key))
}
#[derive(Deserialize)]
struct Change {
    role: String,
    enabled: bool,
    rotate: bool,
}
async fn edit(
    State(s): State<App>,
    Extension(user): Extension<Identity>,
    Path((id, rev)): Path<(i32, i32)>,
    Json(data): Json<Change>,
) -> Result<Json<Option<String>>> {
    if user.id == id {
        return Err(Code::FORBIDDEN);
    }
    let key = data
        .rotate
        .then(sessions::random_key)
        .transpose()
        .map_err(|_| Code::INTERNAL_SERVER_ERROR)?;
    sqlx::query_scalar::<_,i32>("UPDATE panel_users SET revision=revision+1,role=$3,enabled=$4,key_hash=coalesce(sha256(convert_to($5,'UTF8')),key_hash) WHERE id=$1 AND revision=$2 RETURNING id").bind(id).bind(rev).bind(role(&data.role)?).bind(data.enabled).bind(key.as_deref()).fetch_one(&s.db).await.map_err(db_error)?;
    Ok(Json(key))
}
type Activity = (i64, String, i32, String, String, String, Option<i32>);
async fn activity(State(s): State<App>) -> Result<Json<Vec<Activity>>> {
    sqlx::query_as("SELECT id,to_char(occurred AT TIME ZONE 'Asia/Tehran','YYYY-MM-DD HH24:MI:SS'),actor_id,actor,method,path,status FROM panel_activity ORDER BY id DESC LIMIT 100").fetch_all(&s.db).await.map(Json).map_err(db_error)
}
