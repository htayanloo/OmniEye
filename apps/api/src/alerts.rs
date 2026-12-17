use super::*;
use axum::Extension;

#[derive(Serialize)]
pub(super) struct Alerts {
    scenes: Vec<(i64, String, i64, DbJson<serde_json::Value>)>,
    shifts: Vec<(String, i32, String, String, i64, Option<i64>)>,
    cameras: Vec<(i32, String, Option<i64>, Option<i64>, bool)>,
}

pub(super) async fn list(
    State(s): State<App>,
    Extension(user): Extension<accounts::Identity>,
) -> Result<Json<Alerts>> {
    let (start,end):(String,String)=sqlx::query_as("SELECT to_char(d-2,'YYYY-MM-DD'),to_char(d,'YYYY-MM-DD') FROM (SELECT (now() AT TIME ZONE 'Asia/Tehran')::date AS d) t").fetch_one(&s.db).await.map_err(db_error)?;
    let shifts=sqlx::query_as(concat!(
 "WITH rows_by_slot(day,person,label,team,plan,begins,ends,grace,cutoff,ts,observed,direction,exception) AS (",
 include_str!("shift_report.sql"),
 ") SELECT day,person,label,plan,coalesce(first_in,cutoff),first_in-deadline FROM (
 SELECT day,person,label,plan,cutoff,ts,begins+grace*60000 AS deadline,
 min(observed) FILTER(WHERE direction='ورود') AS first_in,count(observed) AS hits
 FROM rows_by_slot WHERE exception IS NULL
 GROUP BY day,person,label,plan,cutoff,ts,begins,grace
 ) a WHERE (hits=0 AND ts>=cutoff) OR (first_in>deadline AND first_in<=ts)
 ORDER BY 5 DESC,person LIMIT 501"
 )).bind(start).bind(end).bind(None::<i32>).bind(None::<i32>).fetch_all(&s.db).await.map_err(db_error)?;
    let cameras = if user.role == "admin" {
        sqlx::query_as("SELECT c.id,c.data->>'name',
 floor(extract(epoch FROM h.offline_since)*1000)::bigint,
 CASE WHEN h.unmatched_at>now()-interval '24 hours' THEN floor(extract(epoch FROM h.unmatched_at)*1000)::bigint END,
 h.checked_at IS NULL OR h.checked_at<now()-interval '3 minutes'
 FROM cameras c LEFT JOIN camera_health h ON c.id=h.camera_id AND c.revision=h.revision
 WHERE c.data->>'enabled'='true' AND coalesce(c.data->>'kind','rtsp')='rtsp' ORDER BY c.id")
 .fetch_all(&s.db).await.map_err(db_error)?
    } else {
        vec![]
    };
    let scenes = if user.role == "admin" {
        sqlx::query_as(
            "SELECT e.id,c.data->>'name',
            floor(extract(epoch FROM e.taken)*1000)::bigint,e.change
            FROM scene_events e JOIN cameras c ON c.id=e.camera_id
            WHERE e.taken > now()-interval '24 hours'
            ORDER BY e.taken DESC,e.id DESC LIMIT 200",
        )
        .fetch_all(&s.db)
        .await
        .map_err(db_error)?
    } else {
        vec![]
    };
    Ok(Json(Alerts {
        shifts,
        cameras,
        scenes,
    }))
}
