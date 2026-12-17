use super::reports::{Filters, iso_day, report_error};
use super::*;

pub(super) fn routes() -> Router<App> {
    Router::new()
        .route("/api/shifts", get(list).post(create))
        .route(
            "/api/shifts/{id}/{revision}",
            axum::routing::put(edit).delete(remove),
        )
        .route("/api/shift-report", post(report))
}

#[derive(Deserialize)]
struct Plan {
    name: String,
    start: String,
    end: String,
    weekdays: Vec<i32>,
    start_min: i32,
    end_min: i32,
    grace: i32,
    members: Vec<i32>,
}
type RecordRow = (
    i32,
    i32,
    String,
    String,
    String,
    Vec<i32>,
    i32,
    i32,
    i32,
    Vec<i32>,
);
async fn list(State(s): State<App>) -> Result<Json<Vec<RecordRow>>> {
    sqlx::query_as("SELECT p.id,p.revision,p.name,to_char(first_day,'YYYY-MM-DD'),to_char(last_day,'YYYY-MM-DD'),
        weekdays,start_min,end_min,grace,ARRAY(SELECT DISTINCT person_id FROM shift_slots WHERE plan_id=p.id ORDER BY person_id)
        FROM shift_plans p ORDER BY first_day DESC,id DESC")
        .fetch_all(&s.db).await.map(Json).map_err(db_error)
}

async fn create(State(s): State<App>, Json(p): Json<Plan>) -> Result<Code> {
    save(s, None, p).await
}
async fn edit(
    State(s): State<App>,
    Path(key): Path<(i32, i32)>,
    Json(p): Json<Plan>,
) -> Result<Code> {
    save(s, Some(key), p).await
}
async fn remove(State(s): State<App>, Path((id, rev)): Path<(i32, i32)>) -> Result<Code> {
    sqlx::query("DELETE FROM shift_plans WHERE id=$1 AND revision=$2 RETURNING id")
        .bind(id)
        .bind(rev)
        .fetch_one(&s.db)
        .await
        .map_err(db_error)?;
    Ok(Code::NO_CONTENT)
}

async fn save(s: App, key: Option<(i32, i32)>, mut p: Plan) -> Result<Code> {
    if !valid_name(&p.name)
        || !iso_day(&p.start)
        || !iso_day(&p.end)
        || p.start > p.end
        || p.members.is_empty()
        || p.weekdays.is_empty()
        || p.weekdays.iter().any(|d| !(0..7).contains(d))
        || !(0..1440).contains(&p.start_min)
        || !(0..1440).contains(&p.end_min)
        || p.start_min == p.end_min
        || !(0..(p.end_min - p.start_min).rem_euclid(1440)).contains(&p.grace)
    {
        return Err(Code::BAD_REQUEST);
    }
    p.members.sort_unstable();
    p.members.dedup();
    let mut tx = s.db.begin().await.map_err(db_error)?;
    let days: i32 = sqlx::query_scalar("SELECT $2::text::date - $1::text::date + 1")
        .bind(&p.start)
        .bind(&p.end)
        .fetch_one(&mut *tx)
        .await
        .map_err(report_error)?;
    if days > 366 || days as usize * p.members.len() > 200000 {
        return Err(Code::PAYLOAD_TOO_LARGE);
    }
    let sql = if key.is_some() {
        "UPDATE shift_plans SET name=$1,first_day=$2::text::date,last_day=$3::text::date,weekdays=$4,
         start_min=$5,end_min=$6,grace=$7,revision=revision+1 WHERE id=$8 AND revision=$9 RETURNING id"
    } else {
        "INSERT INTO shift_plans(name,first_day,last_day,weekdays,start_min,end_min,grace)
         VALUES($1,$2::text::date,$3::text::date,$4,$5,$6,$7) RETURNING id"
    };
    let mut q = sqlx::query_scalar(sql)
        .bind(p.name.trim())
        .bind(&p.start)
        .bind(&p.end)
        .bind(&p.weekdays)
        .bind(p.start_min)
        .bind(p.end_min)
        .bind(p.grace);
    if let Some((id, rev)) = key {
        q = q.bind(id).bind(rev);
    }
    let id: i32 = q.fetch_one(&mut *tx).await.map_err(db_error)?;
    // Serialize competing assignments to the same people before checking adjacent days.
    let locked: Vec<i32> =
        sqlx::query_scalar("SELECT id FROM people WHERE id=ANY($1) ORDER BY id FOR UPDATE")
            .bind(&p.members)
            .fetch_all(&mut *tx)
            .await
            .map_err(db_error)?;
    if locked != p.members {
        return Err(Code::CONFLICT);
    }
    sqlx::query("DELETE FROM shift_slots WHERE plan_id=$1")
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    let slots=sqlx::query("INSERT INTO shift_slots(plan_id,person_id,workday,starts_at,ends_at)
        SELECT p.id, member, d,
          (d + start_min * interval '1 minute') AT TIME ZONE 'Asia/Tehran',
          (d + (end_min + CASE WHEN end_min < start_min THEN 1440 ELSE 0 END) * interval '1 minute') AT TIME ZONE 'Asia/Tehran'
        FROM shift_plans p CROSS JOIN unnest($2::integer[]) AS member
        CROSS JOIN LATERAL generate_series(0,last_day-first_day) AS n
        CROSS JOIN LATERAL (SELECT first_day+n AS d) dates
        WHERE p.id=$1 AND extract(dow FROM d)::int=ANY(weekdays)")
        .bind(id).bind(&p.members).execute(&mut *tx).await.map_err(db_error)?;
    if slots.rows_affected() == 0 {
        return Err(Code::BAD_REQUEST);
    }
    let conflict: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM shift_slots a JOIN shift_slots b
        ON a.person_id=b.person_id AND b.workday IN (a.workday-1,a.workday+1)
        WHERE a.plan_id=$1 AND a.starts_at < b.ends_at AND b.starts_at < a.ends_at)",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await
    .map_err(db_error)?;
    if conflict {
        return Err(Code::CONFLICT);
    }
    tx.commit().await.map_err(db_error)?;
    Ok(Code::NO_CONTENT)
}

type ShiftRow = (
    String,
    i32,
    String,
    Option<String>,
    String,
    i64,
    i64,
    i32,
    i64,
    i64,
    Option<i64>,
    Option<String>,
    Option<String>,
);
async fn report(State(s): State<App>, Json(f): Json<Filters>) -> Result<Json<Vec<ShiftRow>>> {
    if !iso_day(&f.start) || !iso_day(&f.end) || f.start > f.end {
        return Err(Code::BAD_REQUEST);
    }
    let rows: Vec<ShiftRow> =
        sqlx::query_as(concat!(include_str!("shift_report.sql"), " LIMIT 20001"))
            .bind(f.start)
            .bind(f.end)
            .bind(f.person)
            .bind(f.group)
            .fetch_all(&s.db)
            .await
            .map_err(report_error)?;
    if rows.len() > 20000 {
        return Err(Code::PAYLOAD_TOO_LARGE);
    }
    Ok(Json(rows))
}
