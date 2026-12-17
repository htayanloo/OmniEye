use super::*;

#[derive(Deserialize)]
pub(super) struct Range {
    day: String,
    start: u16,
    end: u16,
    #[serde(default)]
    history: bool,
}

// Times are integer seconds. Never extrapolate occupancy beyond the last
// observation or subtract unobserved gaps from occupied time.
pub(super) async fn list(
    State(s): State<App>,
    axum::extract::Query(range): axum::extract::Query<Range>,
) -> Result<Json<Vec<DbJson<serde_json::Value>>>> {
    if !reports::iso_day(&range.day) || range.start >= range.end || range.end > 1440 {
        return Err(Code::BAD_REQUEST);
    }
    sqlx::query_scalar(
        "WITH bounds AS (
            SELECT ($1::text::date + $2::int * interval '1 minute') AT TIME ZONE 'Asia/Tehran' AS lo,
                   least(now(), ($1::text::date + $3::int * interval '1 minute') AT TIME ZONE 'Asia/Tehran') AS hi
         )
         SELECT jsonb_build_object(
           'camera',c.id,'revision',c.revision,'name',c.data->>'name','desk',d,
           'enabled',coalesce((c.data->'engines'->>'desks')::boolean,true),
           'status', CASE WHEN c.data->>'enabled'='true' AND recent.revision=c.revision
                       AND recent.confirmed AND recent.observed>=now()-interval '30 seconds'
                       THEN recent.occupied END,
           'person', CASE WHEN c.data->>'enabled'='true' AND recent.revision=c.revision
                           AND recent.confirmed AND recent.occupied
                           AND recent.observed>=now()-interval '30 seconds'
                      THEN (SELECT CASE WHEN v.observed>=now()-interval '30 seconds'
                                     AND v.observed-v.started>=interval '3 seconds' THEN p.name END
                            FROM desk_visits v JOIN people p ON p.id=v.person_id
                            WHERE v.interval_id=recent.id ORDER BY v.id DESC LIMIT 1) END,
           'visits', CASE WHEN $4::boolean AND hi>lo THEN (
              SELECT jsonb_agg(jsonb_build_object(
                'id',p.id,'name',p.name,
                'start',floor(extract(epoch FROM greatest(v.started,lo))*1000),
                'end',floor(extract(epoch FROM least(v.observed,hi))*1000)
              ) ORDER BY v.started)
              FROM desk_intervals i JOIN desk_visits v ON v.interval_id=i.id
              JOIN people p ON p.id=v.person_id
              WHERE i.camera_id=c.id AND i.desk_id=d->>'id' AND i.confirmed AND i.occupied
                AND v.observed>lo AND v.started<hi AND v.observed-v.started>=interval '3 seconds'
           ) END,
           'vacancies', CASE WHEN $4::boolean AND hi>lo THEN (
              SELECT jsonb_agg(jsonb_build_array(
                floor(extract(epoch FROM greatest(started,lo))*1000),
                floor(extract(epoch FROM least(observed,hi))*1000)
              ) ORDER BY started)
              FROM desk_intervals WHERE camera_id=c.id AND desk_id=d->>'id'
                AND confirmed AND NOT occupied AND observed>lo AND started<hi
           ) END,
           'since',floor(extract(epoch FROM recent.started)*1000),
           'seen',floor(extract(epoch FROM recent.observed)*1000),
           'occupied',coalesce(summary.busy,0),'empty',coalesce(summary.vacant,0),
           'elapsed',greatest(0,floor(extract(epoch FROM hi-lo))))
         FROM cameras c CROSS JOIN bounds
         CROSS JOIN LATERAL jsonb_array_elements(c.data->'desks') d
         LEFT JOIN LATERAL (
           SELECT * FROM desk_intervals WHERE camera_id=c.id AND desk_id=d->>'id'
           ORDER BY id DESC LIMIT 1
         ) recent ON true
         LEFT JOIN LATERAL (
           SELECT floor(sum(seconds) FILTER (WHERE occupied)) busy,
                  floor(sum(seconds) FILTER (WHERE NOT occupied)) vacant
           FROM (
             SELECT occupied,extract(epoch FROM least(observed,hi)-greatest(started,lo)) seconds
             FROM desk_intervals WHERE camera_id=c.id AND desk_id=d->>'id'
               AND confirmed AND observed>lo AND started<hi AND hi>lo
           ) clipped
         ) summary ON true
         ORDER BY c.id,d->>'name'",
    )
    .bind(range.day)
    .bind(i32::from(range.start))
    .bind(i32::from(range.end))
    .bind(range.history)
    .fetch_all(&s.db)
    .await
    .map(Json)
    .map_err(reports::report_error)
}
