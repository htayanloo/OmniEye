use super::*;
use serde_json::Value;

#[derive(Serialize)]
pub(super) struct Resources {
    server: Value,
    cameras: Vec<DbJson<Value>>,
}

// Share one sample across tabs. No camera connections or shell input.
async fn sample() -> Value {
    static CACHE: tokio::sync::Mutex<Option<(Instant, Value)>> =
        tokio::sync::Mutex::const_new(None);
    let mut cache = CACHE.lock().await;
    if let Some((at, value)) = cache.as_ref()
        && at.elapsed() < Duration::from_secs(3)
    {
        return value.clone();
    }
    let mut command = Command::new("python");
    let output = command
        .arg("/encoder/server_metrics.py")
        .stdin(Stdio::null())
        .kill_on_drop(true)
        .output();
    let value = match timeout(Duration::from_secs(3), output).await {
        Ok(Ok(out)) if out.status.success() => {
            serde_json::from_slice::<Value>(&out.stdout).unwrap_or_default()
        }
        _ => Value::Null,
    };
    *cache = Some((Instant::now(), value.clone()));
    value
}

pub(super) async fn list(State(s): State<App>) -> Result<Json<Resources>> {
    let cameras = sqlx::query_scalar(
        "SELECT jsonb_build_object(
        'id',c.id,'name',c.data->>'name','stream',c.data->>'stream',
        'model',c.data->>'model','engines',c.data->'engines',
        'desks',coalesce(jsonb_array_length(c.data->'desks'),0),
        'enabled',(c.data->>'enabled')::boolean,
        'resolution',h.resolution,
        'checked',floor(extract(epoch FROM h.checked_at)*1000),
        'status',CASE WHEN h.checked_at IS NULL OR h.checked_at<now()-interval '45 seconds'
                     THEN 'Unverified'
                     WHEN h.offline_since IS NOT NULL THEN 'Offline'
                     WHEN h.failures=0 THEN 'Online' ELSE 'Unverified' END)
        FROM cameras c LEFT JOIN camera_health h ON h.camera_id=c.id AND h.revision=c.revision
        WHERE coalesce(c.data->>'kind','rtsp')='rtsp' ORDER BY c.id",
    )
    .fetch_all(&s.db)
    .await
    .map_err(db_error)?;
    Ok(Json(Resources {
        server: sample().await,
        cameras,
    }))
}
