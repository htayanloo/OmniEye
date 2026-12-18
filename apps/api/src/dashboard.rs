use super::*;

#[derive(Serialize)]
struct Dashboard {
    limit: usize,
    cameras: Vec<(i32, i32, String, String, String, DbJson<Engines>, bool)>,
}

async fn list(State(s): State<App>) -> Result<Json<Dashboard>> {
    let cameras = sqlx::query_as(
        "SELECT id, revision, data->>'name', data->>'role', data->>'stream',
                coalesce(data->'engines','{}'::jsonb), coalesce(jsonb_array_length(data->'desks'),0)>0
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
    #[serde(default)]
    objects: bool,
    faces: Option<bool>,
}
async fn recognize(
    axum::extract::Query(options): axum::extract::Query<Options>,
    State(s): State<App>,
    Path((id, revision)): Path<(i32, i32)>,
) -> Result<([(&'static str, &'static str); 1], Vec<u8>)> {
    let (stream, DbJson(engines), has_desks): (String, DbJson<Engines>, bool) = sqlx::query_as(
        "SELECT data->>'stream',coalesce(data->'engines','{}'::jsonb),
                coalesce(jsonb_array_length(data->'desks'),0)>0 FROM cameras WHERE id=$1 AND revision=$2
         AND data->>'enabled'='true' AND coalesce(data->>'kind','rtsp')='rtsp'",
    )
    .bind(id)
    .bind(revision)
    .fetch_optional(&s.db)
    .await
    .map_err(db_error)?
    .ok_or(Code::NOT_FOUND)?;
    let faces = options.faces.unwrap_or(true) && engines.faces;
    let objects =
        options.objects && (engines.people || engines.objects || (engines.desks && has_desks));
    if !faces && !objects {
        return Err(Code::BAD_REQUEST);
    }
    let jpeg = s.previews.latest(&stream)?;
    let mode = webcam::CameraMode {
        id,
        revision,
        faces,
        objects,
        track_people: faces && objects && (engines.people || (engines.desks && has_desks)),
    };
    let thumbnails = options.thumbnails && faces && engines.archive;
    let mut output = webcam::analyze(&s, &jpeg, thumbnails, mode).await?;
    if thumbnails {
        let mut data: serde_json::Value =
            serde_json::from_slice(&output.1).map_err(|_| Code::INTERNAL_SERVER_ERROR)?;
        if data.get("unchanged").and_then(|v| v.as_bool()) == Some(true) {
            return Ok(output);
        }
        let faces: sqlx::types::Json<serde_json::Value> =
            sqlx::query_scalar("SELECT capture_sightings($1,$2,$3,$4)")
                .bind(id)
                .bind(revision)
                .bind(jpeg.as_ref())
                .bind(sqlx::types::Json(&data["faces"]))
                .fetch_one(&s.db)
                .await
                .map_err(db_error)?;
        data["faces"] = faces.0;
        output.1 = serde_json::to_vec(&data).map_err(|_| Code::INTERNAL_SERVER_ERROR)?;
    }
    Ok(output)
}

async fn reset_scene(State(s): State<App>, Path((id, revision)): Path<(i32, i32)>) -> Result<Code> {
    sqlx::query("DELETE FROM scene_state WHERE camera_id=$1 AND revision=$2")
        .bind(id)
        .bind(revision)
        .execute(&s.db)
        .await
        .map_err(db_error)?;
    Ok(Code::NO_CONTENT)
}

pub(super) fn routes() -> Router<App> {
    Router::new()
        .route("/api/dashboard", get(list))
        .route(
            "/api/dashboard/{id}/{revision}/scene",
            axum::routing::delete(reset_scene),
        )
        .route("/api/dashboard/{id}/{revision}/recognize", post(recognize))
}
