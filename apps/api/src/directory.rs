use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};

pub(super) fn routes() -> Router<App> {
    Router::new()
        .route("/api/directory", get(directory))
        .route("/api/groups", post(add_group))
        .route(
            "/api/groups/{id}/{revision}",
            axum::routing::put(rename).delete(delete_group),
        )
        .route(
            "/api/people",
            post(add_person).layer(DefaultBodyLimit::max(10 * 1024 * 1024)),
        )
        .route(
            "/api/people/{id}/{revision}/status",
            get(super::enrollment::status),
        )
        .route(
            "/api/people/{id}/{revision}",
            get(photos)
                .put(edit_person)
                .delete(delete_person)
                .layer(DefaultBodyLimit::max(10 * 1024 * 1024)),
        )
}

#[derive(Serialize)]
struct Directory {
    groups: Vec<(i32, i32, String)>,
    people: Vec<(i32, i32, String, Option<i32>, i64)>,
}

async fn directory(State(s): State<App>) -> Result<Json<Directory>> {
    let groups = sqlx::query_as("SELECT id,revision,name FROM person_groups ORDER BY name")
        .fetch_all(&s.db)
        .await
        .map_err(db_error)?;
    let people = sqlx::query_as("SELECT p.id,p.revision,p.name,p.group_id,count(f.id)
        FROM people p LEFT JOIN person_photos f ON f.person_id=p.id GROUP BY p.id ORDER BY p.name,p.id")
        .fetch_all(&s.db).await.map_err(db_error)?;
    Ok(Json(Directory { groups, people }))
}

fn name(value: &str) -> Result<&str> {
    if !valid_name(value) || value.chars().any(char::is_control) {
        return Err(Code::BAD_REQUEST);
    }
    Ok(value.trim())
}
async fn add_group(State(s): State<App>, Json(value): Json<String>) -> Result<Json<i32>> {
    sqlx::query_scalar("INSERT INTO person_groups(name) VALUES ($1) RETURNING id")
        .bind(name(&value)?)
        .fetch_one(&s.db)
        .await
        .map(Json)
        .map_err(db_error)
}
type Version = (i32, i32);
async fn rename(
    State(s): State<App>,
    Path((id, rev)): Path<Version>,
    Json(value): Json<String>,
) -> Result<Code> {
    sqlx::query("UPDATE person_groups SET name=$3, revision=revision+1 WHERE id=$1 AND revision=$2 RETURNING id")
        .bind(id).bind(rev).bind(name(&value)?).fetch_one(&s.db).await.map_err(db_error)?;
    Ok(Code::NO_CONTENT)
}
async fn delete_group(State(s): State<App>, Path((id, rev)): Path<Version>) -> Result<Code> {
    sqlx::query("DELETE FROM person_groups WHERE id=$1 AND revision=$2 RETURNING id")
        .bind(id)
        .bind(rev)
        .fetch_one(&s.db)
        .await
        .map_err(db_error)?;
    Ok(Code::NO_CONTENT)
}
async fn delete_person(State(s): State<App>, Path((id, rev)): Path<Version>) -> Result<Code> {
    sqlx::query("DELETE FROM people WHERE id=$1 AND revision=$2 RETURNING id")
        .bind(id)
        .bind(rev)
        .fetch_one(&s.db)
        .await
        .map_err(db_error)?;
    Ok(Code::NO_CONTENT)
}
const PREFIX: &str = "data:image/jpeg;base64,";
async fn photos(State(s): State<App>, Path((id, rev)): Path<Version>) -> Result<Json<Vec<String>>> {
    let rows: Vec<Option<Vec<u8>>> = sqlx::query_scalar("SELECT f.jpeg FROM people p LEFT JOIN person_photos f ON p.id=f.person_id WHERE p.id=$1 AND p.revision=$2 ORDER BY f.id")
        .bind(id).bind(rev).fetch_all(&s.db).await.map_err(db_error)?;
    if rows.is_empty() {
        return Err(Code::CONFLICT);
    }
    Ok(Json(
        rows.into_iter()
            .flatten()
            .map(|bytes| format!("{PREFIX}{}", STANDARD.encode(bytes)))
            .collect(),
    ))
}

#[derive(Deserialize)]
struct Person {
    name: String,
    group_id: Option<i32>,
    photos: Vec<String>,
}
fn decode(values: Vec<String>) -> Result<Vec<Vec<u8>>> {
    let mut images = Vec::new();
    if values.len() > 20 {
        return Err(Code::BAD_REQUEST);
    }
    for value in values {
        let bytes = STANDARD
            .decode(value.strip_prefix(PREFIX).ok_or(Code::BAD_REQUEST)?)
            .map_err(|_| Code::BAD_REQUEST)?;
        if bytes.len() > 350_000 || images.contains(&bytes) {
            return Err(Code::BAD_REQUEST);
        }
        let mut decoder = jpeg_decoder::Decoder::new(bytes.as_slice());
        decoder.read_info().map_err(|_| Code::BAD_REQUEST)?;
        let info = decoder.info().ok_or(Code::BAD_REQUEST)?;
        if info.width > 1024 || info.height > 1024 {
            return Err(Code::BAD_REQUEST);
        }
        decoder.decode().map_err(|_| Code::BAD_REQUEST)?;
        images.push(bytes);
    }
    Ok(images)
}
async fn add_person(State(s): State<App>, Json(p): Json<Person>) -> Result<Json<i32>> {
    save(s, None, p).await
}
async fn edit_person(
    State(s): State<App>,
    Path(version): Path<Version>,
    Json(p): Json<Person>,
) -> Result<Json<i32>> {
    save(s, Some(version), p).await
}
async fn save(s: App, version: Option<Version>, p: Person) -> Result<Json<i32>> {
    let label = name(&p.name)?;
    let images = tokio::task::spawn_blocking(move || decode(p.photos))
        .await
        .map_err(|_| Code::SERVICE_UNAVAILABLE)??;
    let mut tx = s.db.begin().await.map_err(db_error)?;
    let id:i32=if let Some((id,rev))=version {
        sqlx::query_scalar("UPDATE people SET name=$1,group_id=$2,revision=revision+1 WHERE id=$3 AND revision=$4 RETURNING id")
            .bind(label).bind(p.group_id).bind(id).bind(rev).fetch_one(&mut *tx).await
    } else {
        sqlx::query_scalar("INSERT INTO people(name,group_id) VALUES ($1,$2) RETURNING id")
            .bind(label).bind(p.group_id).fetch_one(&mut *tx).await
    }.map_err(db_error)?;
    // Keep photo IDs and embeddings for unchanged images.
    let old: Vec<(i32, Vec<u8>)> =
        sqlx::query_as("SELECT id,jpeg FROM person_photos WHERE person_id=$1")
            .bind(id)
            .fetch_all(&mut *tx)
            .await
            .map_err(db_error)?;
    for (photo, bytes) in &old {
        if !images.contains(bytes) {
            sqlx::query("DELETE FROM person_photos WHERE id=$1")
                .bind(*photo)
                .execute(&mut *tx)
                .await
                .map_err(db_error)?;
        }
    }
    let mut added = false;
    for bytes in images {
        if !old.iter().any(|(_, data)| *data == bytes) {
            added = true;
            sqlx::query("INSERT INTO person_photos(person_id,jpeg) VALUES ($1,$2)")
                .bind(id)
                .bind(bytes)
                .execute(&mut *tx)
                .await
                .map_err(db_error)?;
        }
    }
    tx.commit().await.map_err(db_error)?;
    if added {
        s.enrollment.notify_one();
    }
    Ok(Json(id))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_invalid_entries() {
        assert!(name("   ").is_err());
        assert_eq!(name("  نمونه ").unwrap(), "نمونه");
        assert!(decode(vec![]).unwrap().is_empty());
        assert!(decode(vec![format!("{PREFIX}YWJj")]).is_err());
        assert!(decode(vec!["invalid".into(); 7]).is_err());
    }
}
