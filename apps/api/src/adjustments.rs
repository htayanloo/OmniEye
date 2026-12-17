use super::reports::{iso_day, report_error};
use super::*;

pub(super) fn routes() -> Router<App> {
    Router::new()
        .route("/api/adjustments", post(create))
        .route("/api/adjustments/history", post(history))
        .route("/api/adjustments/{id}", axum::routing::delete(revoke))
}

#[derive(Deserialize)]
struct Range {
    start: String,
    end: String,
    person: Option<i32>,
}

#[derive(Deserialize)]
struct Change {
    #[serde(flatten)]
    range: Range,
    kind: String,
    reason: String,
    event: Option<i64>,
    role: Option<String>,
    seconds: Option<i32>,
}

fn valid_range(f: &Range) -> bool {
    iso_day(&f.start) && iso_day(&f.end) && f.start <= f.end
}

async fn create(State(s): State<App>, Json(c): Json<Change>) -> Result<Code> {
    let f = &c.range;
    if !valid_range(f) || !valid_name(&c.reason) || (c.kind == "holiday") != f.person.is_none() {
        return Err(Code::BAD_REQUEST);
    }
    if matches!(c.kind.as_str(), "leave" | "mission" | "holiday") {
        if c.event.is_some() || c.seconds.is_some() || c.role.is_some() {
            return Err(Code::BAD_REQUEST);
        }
        let result=sqlx::query("INSERT INTO attendance_adjustments(workday,kind,person_id,reason)
            SELECT $1::text::date+n,$3,$4,$5 FROM generate_series(0,
              CASE WHEN $2::text::date-$1::text::date<366 THEN $2::text::date-$1::text::date ELSE -1 END) AS days(n)")
            .bind(&f.start).bind(&f.end).bind(&c.kind).bind(f.person).bind(c.reason.trim())
            .execute(&s.db).await.map_err(report_error)?;
        if result.rows_affected() == 0 {
            return Err(Code::BAD_REQUEST);
        }
    } else {
        if f.start != f.end
            || !matches!(c.kind.as_str(), "add" | "replace" | "exclude")
            || (c.kind == "add") != c.event.is_none()
        {
            return Err(Code::BAD_REQUEST);
        }
        if c.kind == "exclude" {
            if c.seconds.is_some() || c.role.is_some() {
                return Err(Code::BAD_REQUEST);
            }
        } else if !matches!(c.role.as_deref(), Some("ورود" | "خروج" | "حضور"))
            || !matches!(c.seconds, Some(0..=86399))
        {
            return Err(Code::BAD_REQUEST);
        }
        let result=sqlx::query("INSERT INTO attendance_adjustments(workday,kind,person_id,event_id,effective_at,role,reason)
            SELECT $1::text::date,$2,$3,$4,
              ($1::text::date + $5::integer * interval '1 second') AT TIME ZONE 'Asia/Tehran',$6,$7
            WHERE $4::bigint IS NULL OR EXISTS(
              SELECT 1 FROM attendance_events e WHERE e.id=$4 AND e.person_id=$3
              AND (e.observed_at AT TIME ZONE 'Asia/Tehran')::date=$1::text::date)")
            .bind(&f.start).bind(&c.kind).bind(f.person).bind(c.event).bind(c.seconds).bind(c.role).bind(c.reason.trim())
            .execute(&s.db).await.map_err(report_error)?;
        if result.rows_affected() == 0 {
            return Err(Code::CONFLICT);
        }
    }
    Ok(Code::NO_CONTENT)
}

async fn revoke(State(s): State<App>, Path(id): Path<i32>) -> Result<Code> {
    sqlx::query(
        "UPDATE attendance_adjustments SET revoked_at=clock_timestamp()
        WHERE id=$1 AND revoked_at IS NULL RETURNING id",
    )
    .bind(id)
    .fetch_one(&s.db)
    .await
    .map_err(db_error)?;
    Ok(Code::NO_CONTENT)
}

#[derive(Serialize)]
struct History {
    changes: Vec<(
        i32,
        String,
        String,
        Option<i32>,
        Option<String>,
        Option<i64>,
        Option<String>,
        Option<String>,
        String,
        String,
        Option<String>,
    )>,
    originals: Vec<(i64, String, String, String, bool)>,
}
async fn history(State(s): State<App>, Json(f): Json<Range>) -> Result<Json<History>> {
    if !valid_range(&f) {
        return Err(Code::BAD_REQUEST);
    }
    let changes = sqlx::query_as(
        "SELECT a.id,to_char(a.workday,'YYYY-MM-DD'),a.kind,a.person_id,p.name,a.event_id,
        a.role,to_char(a.effective_at AT TIME ZONE 'Asia/Tehran','HH24:MI:SS'),a.reason,
        to_char(a.created_at AT TIME ZONE 'Asia/Tehran','YYYY-MM-DD HH24:MI:SS'),
        to_char(a.revoked_at AT TIME ZONE 'Asia/Tehran','YYYY-MM-DD HH24:MI:SS')
        FROM attendance_adjustments a LEFT JOIN people p ON a.person_id=p.id
        WHERE workday BETWEEN $1::text::date AND $2::text::date
        AND ($3::integer IS NULL OR a.person_id=$3 OR a.person_id IS NULL)
        ORDER BY a.workday DESC,a.id DESC LIMIT 2001",
    )
    .bind(&f.start)
    .bind(&f.end)
    .bind(f.person)
    .fetch_all(&s.db)
    .await
    .map_err(report_error)?;
    let originals = if f.person.is_some() && f.start == f.end {
        sqlx::query_as("SELECT e.id,to_char(e.observed_at AT TIME ZONE 'Asia/Tehran','HH24:MI:SS'),e.role,e.camera_name,
            EXISTS(SELECT 1 FROM attendance_adjustments a WHERE a.event_id=e.id AND revoked_at IS NULL)
            FROM attendance_events e WHERE e.person_id=$1
            AND e.observed_at>=($2::text::date::timestamp AT TIME ZONE 'Asia/Tehran')
            AND e.observed_at<(($2::text::date+1)::timestamp AT TIME ZONE 'Asia/Tehran')
            ORDER BY e.observed_at,e.id LIMIT 2001")
            .bind(f.person).bind(&f.start).fetch_all(&s.db).await.map_err(report_error)?
    } else {
        vec![]
    };
    if changes.len() > 2000 || originals.len() > 2000 {
        return Err(Code::PAYLOAD_TOO_LARGE);
    }
    Ok(Json(History { changes, originals }))
}
