use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};

pub(super) fn routes() -> Router<App> {
    Router::new()
        .route("/api/archive", post(search))
        .route("/api/archive/policy", get(policy).put(change))
        .route("/api/archive/{id}", get(frame).delete(remove))
}
const CLEAN: &str = "DELETE FROM face_frames WHERE taken < now() - (SELECT days FROM archive_policy)*interval '1 day'";
pub(super) async fn cleanup(db: PgPool) {
    let mut retention = tokio::time::interval(Duration::from_secs(900));
    let mut tracks = tokio::time::interval(Duration::from_secs(30));
    loop {
        let query = tokio::select! {
            _ = retention.tick() => {
                if sqlx::query("DELETE FROM scene_events WHERE taken < now()-interval '24 hours'")
                    .execute(&db).await.is_err() {
                    eprintln!("scene cleanup failed")
                }
                if sqlx::query("DELETE FROM desk_visits WHERE observed < now()-interval '30 days'")
                    .execute(&db).await.is_err() {
                    eprintln!("desk visit cleanup failed")
                }
                if sqlx::query("DELETE FROM desk_intervals WHERE observed < now()-interval '30 days'")
                    .execute(&db).await.is_err() {
                    eprintln!("desk cleanup failed")
                }
                CLEAN
            },
            _ = tracks.tick() => {
                if sqlx::query("DELETE FROM building_presence WHERE seen < now()-interval '15 seconds'")
                    .execute(&db).await.is_err() {
                    eprintln!("building presence cleanup failed")
                }
                "DELETE FROM unknown_tracks WHERE last_seen <= now() - interval '60 seconds'"
            },
        };
        if sqlx::query(query).execute(&db).await.is_err() {
            eprintln!("archive cleanup failed")
        }
    }
}
async fn policy(State(s): State<App>) -> Result<Json<i32>> {
    sqlx::query_scalar("SELECT days FROM archive_policy")
        .fetch_one(&s.db)
        .await
        .map(Json)
        .map_err(db_error)
}
async fn change(State(s): State<App>, Json(days): Json<i32>) -> Result<Code> {
    if !(1..=365).contains(&days) {
        return Err(Code::BAD_REQUEST);
    }
    let mut tx = s.db.begin().await.map_err(db_error)?;
    sqlx::query("UPDATE archive_policy SET days=$1")
        .bind(days)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    sqlx::query(CLEAN)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    Ok(Code::NO_CONTENT)
}
#[derive(Deserialize)]
struct Filters {
    start: String,
    end: String,
    camera: String,
    person: String,
    status: String,
    before: Option<i64>,
}
type Row = (i64, String, String, DbJson<Vec<Face>>);
#[derive(Deserialize, Serialize)]
struct Face {
    id: Option<i32>,
    name: Option<String>,
    score: Option<f64>,
    portrait: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    suggestion: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pose: Option<String>,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}
async fn search(State(s): State<App>, Json(f): Json<Filters>) -> Result<Json<Vec<Row>>> {
    if !reports::iso_day(&f.start)
        || !reports::iso_day(&f.end)
        || f.start > f.end
        || !matches!(f.status.as_str(), "all" | "known" | "unknown")
    {
        return Err(Code::BAD_REQUEST);
    }
    sqlx::query_as("SELECT a.id,to_char(a.taken AT TIME ZONE 'Asia/Tehran','YYYY-MM-DD HH24:MI:SS'),a.camera_name,m.hits
 FROM face_frames a CROSS JOIN LATERAL (
 SELECT jsonb_agg(face) AS hits FROM jsonb_array_elements(a.faces) face
 WHERE ($4='' OR strpos(lower(face->>'name'),lower($4))>0 OR face->>'id'=$4)
 AND ($5='all' OR ($5='known')=(face->>'id' IS NOT NULL))
 ) m
 WHERE a.taken>=($1::text::date::timestamp AT TIME ZONE 'Asia/Tehran')
 AND a.taken<(($2::text::date+1)::timestamp AT TIME ZONE 'Asia/Tehran')
 AND ($3='' OR strpos(lower(a.camera_name),lower($3))>0 OR a.camera::text=$3)
 AND ($6::bigint IS NULL OR a.id<$6) AND m.hits IS NOT NULL
 ORDER BY a.id DESC LIMIT 25").bind(f.start).bind(f.end).bind(f.camera.trim()).bind(f.person.trim()).bind(f.status).bind(f.before).fetch_all(&s.db).await.map(Json).map_err(reports::report_error)
}
async fn frame(State(s): State<App>, Path(id): Path<i64>) -> Result<Json<String>> {
    let jpeg: Vec<u8> = sqlx::query_scalar("SELECT jpeg FROM face_frames WHERE id=$1")
        .bind(id)
        .fetch_optional(&s.db)
        .await
        .map_err(db_error)?
        .ok_or(Code::NOT_FOUND)?;
    Ok(Json(format!(
        "data:image/jpeg;base64,{}",
        STANDARD.encode(jpeg)
    )))
}
async fn remove(State(s): State<App>, Path(id): Path<i64>) -> Result<Code> {
    sqlx::query("DELETE FROM face_frames WHERE id=$1")
        .bind(id)
        .execute(&s.db)
        .await
        .map_err(db_error)?;
    Ok(Code::NO_CONTENT)
}
