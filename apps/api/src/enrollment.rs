use super::*;
use tokio::sync::Notify;

const VERSION: &str = include_str!("../../encoder/src/model_version.txt");

pub(super) async fn status(
    State(s): State<App>,
    Path((id, revision)): Path<(i32, i32)>,
) -> Result<Json<Vec<String>>> {
    let model = std::env::var("FACE_MODEL").unwrap_or_else(|_| "sface".into());
    let version = if model == "sface" {
        VERSION.trim().to_owned()
    } else {
        format!(
            "{model}-scrfd-v1-{}",
            std::env::var("FACE_FINGERPRINT").unwrap_or_default()
        )
    };
    // Match the order of directory::photos without fetching the JPEGs again.
    let rows: Vec<Option<String>> = sqlx::query_scalar(
        "SELECT CASE WHEN f.id IS NULL THEN NULL
                     WHEN e.photo_id IS NOT NULL THEN 'ready'
                     ELSE coalesce(r.reason, 'pending') END
         FROM people p LEFT JOIN person_photos f ON f.person_id=p.id
         LEFT JOIN face_embeddings e ON e.photo_id=f.id AND e.model=$4 AND e.model_version=$3
         LEFT JOIN photo_rejections r ON r.photo_id=f.id AND r.model=$4 AND r.model_version=$3
         WHERE p.id=$1 AND p.revision=$2 ORDER BY f.id",
    )
    .bind(id)
    .bind(revision)
    .bind(&version)
    .bind(&model)
    .fetch_all(&s.db)
    .await
    .map_err(db_error)?;
    if rows.is_empty() {
        return Err(Code::CONFLICT);
    }
    Ok(Json(rows.into_iter().flatten().collect()))
}

pub(super) fn start() -> Arc<Notify> {
    let wake = Arc::new(Notify::new());
    let signal = wake.clone();
    tokio::spawn(async move {
        loop {
            // The database is the durable queue. Scan on startup and coalesce concurrent saves.
            let mut command = Command::new("/usr/local/bin/python");
            command
                .current_dir("/encoder")
                .args(["encode.py", "--pending"])
                .env_remove("ADMIN_KEY")
                .stdin(Stdio::null())
                .kill_on_drop(true);
            let result = timeout(Duration::from_secs(300), command.status()).await;
            if matches!(result, Ok(Ok(status)) if status.success()) {
                signal.notified().await;
            } else {
                eprintln!("Photo processing failed. Retrying in 30 seconds.");
                tokio::time::sleep(Duration::from_secs(30)).await;
            }
        }
    });
    wake
}
