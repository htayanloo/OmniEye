use super::*;

#[derive(Serialize)]
struct Dashboard {
    limit: usize,
    cameras: Vec<(i32, i32, String, String, String)>,
}

async fn list(State(s): State<App>) -> Result<Json<Dashboard>> {
    let cameras = sqlx::query_as(
        "SELECT id, revision, data->>'name', data->>'role', data->>'stream'
         FROM cameras WHERE data->>'enabled'='true' AND coalesce(data->>'kind','rtsp')='rtsp'
         ORDER BY id",
    )
    .fetch_all(&s.db)
    .await
    .map_err(db_error)?;
    Ok(Json(Dashboard {
        limit: s.preview_limit,
        cameras,
    }))
}

#[derive(Deserialize, Default)]
struct Options {
    #[serde(default)]
    thumbnails: bool,
}
async fn recognize(
    axum::extract::Query(options): axum::extract::Query<Options>,
    State(s): State<App>,
    Path((id, revision)): Path<(i32, i32)>,
) -> Result<([(&'static str, &'static str); 1], Vec<u8>)> {
    let stream: String = sqlx::query_scalar(
        "SELECT data->>'stream' FROM cameras WHERE id=$1 AND revision=$2
         AND data->>'enabled'='true' AND coalesce(data->>'kind','rtsp')='rtsp'",
    )
    .bind(id)
    .bind(revision)
    .fetch_optional(&s.db)
    .await
    .map_err(db_error)?
    .ok_or(Code::NOT_FOUND)?;
    let jpeg = s.previews.latest(&stream)?;
    let output = webcam::analyze(&s, &jpeg, options.thumbnails).await?;
    if options.thumbnails {
        let data = std::str::from_utf8(&output.1).map_err(|_| Code::INTERNAL_SERVER_ERROR)?;
        sqlx::query("SELECT archive_capture($1,$2,$3,$4::text::jsonb->'faces')")
            .bind(id)
            .bind(revision)
            .bind(jpeg.as_ref())
            .bind(data)
            .execute(&s.db)
            .await
            .map_err(db_error)?;
    }
    Ok(output)
}

pub(super) fn routes() -> Router<App> {
    Router::new()
        .route("/api/dashboard", get(list))
        .route("/api/dashboard/{id}/{revision}/recognize", post(recognize))
}
