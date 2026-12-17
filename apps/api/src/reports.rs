use super::*;

#[derive(Deserialize)]
pub(super) struct Filters {
    pub(super) start: String,
    pub(super) end: String,
    pub(super) person: Option<i32>,
    pub(super) group: Option<i32>,
}

pub(super) fn iso_day(value: &str) -> bool {
    value.len() == 10
        && value.as_bytes().iter().enumerate().all(|(i, b)| {
            if i == 4 || i == 7 {
                *b == b'-'
            } else {
                b.is_ascii_digit()
            }
        })
}

type Row = (
    i64,
    String,
    i32,
    String,
    Option<String>,
    String,
    String,
    String,
    Option<f64>,
);

pub(super) async fn report(State(s): State<App>, Json(f): Json<Filters>) -> Result<Json<Vec<Row>>> {
    if !iso_day(&f.start) || !iso_day(&f.end) || f.start > f.end {
        return Err(Code::BAD_REQUEST);
    }
    // Local midnight boundaries include the entire final day regardless of browser time zone.
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT floor(extract(epoch FROM e.observed_at)*1000)::bigint,
                to_char(e.observed_at AT TIME ZONE 'Asia/Tehran','YYYY-MM-DD HH24:MI:SS'),
                p.id,p.name,g.name,e.camera_name,e.role,e.zone,e.similarity
           FROM effective_events e
           JOIN people p ON p.id=e.person_id
           LEFT JOIN person_groups g ON g.id=p.group_id
          WHERE e.observed_at >= ($1::text::date::timestamp AT TIME ZONE 'Asia/Tehran')
            AND e.observed_at < (($2::text::date + 1)::timestamp AT TIME ZONE 'Asia/Tehran')
            AND ($3::integer IS NULL OR e.person_id=$3)
            AND ($4::integer IS NULL OR p.group_id=$4)
          ORDER BY e.observed_at,e.id LIMIT 20001",
    )
    .bind(&f.start)
    .bind(&f.end)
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

pub(super) fn report_error(error: sqlx::Error) -> Code {
    match error {
        sqlx::Error::Database(ref e) if matches!(e.code().as_deref(), Some("22007" | "22008")) => {
            Code::BAD_REQUEST
        }
        _ => db_error(error),
    }
}
