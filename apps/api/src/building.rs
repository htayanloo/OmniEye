use super::*;

pub(super) fn routes() -> Router<App> {
    Router::new()
        .route("/api/building", get(list).put(place))
        .route("/api/building/photo/{id}", get(photo))
        .route("/api/building/layout", get(layout).put(update_layout))
}

#[derive(Serialize, Deserialize)]
struct Layout {
    version: i32,
    maps: Vec<Site>,
}
#[derive(Serialize, Deserialize)]
struct Site {
    name: String,
    buildings: Vec<Block>,
}
#[derive(Serialize, Deserialize)]
struct Block {
    name: String,
    x: i32,
    y: i32,
    floors: Vec<Floor>,
}
#[derive(Serialize, Deserialize)]
struct Floor {
    id: i32,
    name: String,
    yard: bool,
    tiles: String,
}

impl Layout {
    fn valid(&self) -> bool {
        let mut ids = std::collections::HashSet::new();
        !self.maps.is_empty()
            && self.maps.iter().all(|m| {
                valid_name(&m.name)
                    && !m.buildings.is_empty()
                    && m.buildings.iter().all(|b| {
                        valid_name(&b.name)
                            && (-1000..=1000).contains(&b.x)
                            && (-1000..=1000).contains(&b.y)
                            && b.floors.iter().any(|f| !f.yard)
                            && b.floors.iter().filter(|f| f.yard).count() <= 1
                            && b.floors.iter().all(|f| {
                                valid_name(&f.name)
                                    && f.id >= 0
                                    && ids.insert(f.id)
                                    && f.tiles.len() == 24 * 14
                                    && f.tiles.bytes().all(|t| b".fwvpgtsd".contains(&t))
                                    && f.tiles.bytes().any(|t| t != b'.')
                            })
                    })
            })
    }

    fn supports(&self, id: i32, x: f64, y: f64) -> bool {
        let cell = ((y * 14.) as usize).min(13) * 24 + ((x * 24.) as usize).min(23);
        self.maps
            .iter()
            .flat_map(|m| &m.buildings)
            .flat_map(|b| &b.floors)
            .any(|f| f.id == id && f.tiles.as_bytes().get(cell).is_some_and(|&t| t != b'.'))
    }
}
async fn layout(State(s): State<App>) -> Result<Json<Layout>> {
    let (version, DbJson(maps)) = sqlx::query_as("SELECT version,maps FROM building_layout")
        .fetch_one(&s.db)
        .await
        .map_err(db_error)?;
    Ok(Json(Layout { version, maps }))
}
async fn update_layout(State(s): State<App>, Json(input): Json<Layout>) -> Result<Json<i32>> {
    if !input.valid() {
        return Err(Code::BAD_REQUEST);
    }
    let mut tx = s.db.begin().await.map_err(db_error)?;
    let version: i32 = sqlx::query_scalar(
        "UPDATE building_layout SET maps=$1,version=version+1
        WHERE version=$2 RETURNING version",
    )
    .bind(DbJson(&input.maps))
    .bind(input.version)
    .fetch_one(&mut *tx)
    .await
    .map_err(db_error)?;
    let pins: Vec<(i32, f64, f64)> =
        sqlx::query_as("SELECT level,x,y FROM building_pins WHERE level IS NOT NULL")
            .fetch_all(&mut *tx)
            .await
            .map_err(db_error)?;
    if pins.iter().any(|&(l, x, y)| !input.supports(l, x, y)) {
        return Err(Code::UNPROCESSABLE_ENTITY);
    }
    tx.commit().await.map_err(db_error)?;
    Ok(Json(version))
}

#[derive(Deserialize)]
struct Point {
    level: i32,
    x: f64,
    y: f64,
}

#[derive(Deserialize)]
struct Placement {
    id: i32,
    revision: i32,
    version: i32,
    point: Option<Point>,
    layout_version: Option<i32>,
}

async fn place(State(s): State<App>, Json(input): Json<Placement>) -> Result<Code> {
    let (level, x, y) = match input.point {
        Some(p) if p.level >= 0 && (0.0..=1.0).contains(&p.x) && (0.0..=1.0).contains(&p.y) => {
            (Some(p.level), Some(p.x), Some(p.y))
        }
        None => (None, None, None),
        _ => return Err(Code::BAD_REQUEST),
    };
    let mut tx = s.db.begin().await.map_err(db_error)?;
    let (version, DbJson(maps)) =
        sqlx::query_as("SELECT version,maps FROM building_layout FOR SHARE")
            .fetch_one(&mut *tx)
            .await
            .map_err(db_error)?;
    if input.layout_version.is_some_and(|v| v != version) {
        return Err(Code::CONFLICT);
    }
    if let (Some(l), Some(x), Some(y)) = (level, x, y) {
        let plan = Layout { version, maps };
        if !plan.supports(l, x, y) {
            return Err(Code::BAD_REQUEST);
        }
    }
    sqlx::query(
        "SELECT id FROM cameras WHERE id=$1 AND revision=$2
        AND coalesce(data->>'kind','rtsp')='rtsp' FOR UPDATE",
    )
    .bind(input.id)
    .bind(input.revision)
    .fetch_one(&mut *tx)
    .await
    .map_err(db_error)?;
    sqlx::query("INSERT INTO building_pins(camera_id,version) VALUES($1,0) ON CONFLICT DO NOTHING")
        .bind(input.id)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    sqlx::query(
        "UPDATE building_pins SET level=$3,x=$4,y=$5,version=version+1
        WHERE camera_id=$1 AND version=$2 RETURNING version",
    )
    .bind(input.id)
    .bind(input.version)
    .bind(level)
    .bind(x)
    .bind(y)
    .fetch_one(&mut *tx)
    .await
    .map_err(db_error)?;
    tx.commit().await.map_err(db_error)?;
    Ok(Code::NO_CONTENT)
}

async fn list(State(s): State<App>) -> Result<Json<Vec<DbJson<serde_json::Value>>>> {
    sqlx::query_scalar(
        "SELECT jsonb_build_object(
          'layoutVersion',(SELECT version FROM building_layout),'id', c.id, 'revision', c.revision, 'name', c.data->>'name',
          'stream', c.data->>'stream','engines',c.data->'engines',
          'enabled', (c.data->>'enabled')::boolean,
          'version',coalesce(b.version,0),
          'point', CASE WHEN b.level IS NOT NULL THEN
            jsonb_build_object('level',b.level,'x',b.x,'y',b.y) END,
          'health',CASE WHEN c.data->>'enabled'!='true' THEN 'Inactive'
            WHEN h.checked_at>now()-interval '45 seconds' AND h.offline_since IS NOT NULL THEN 'Offline'
            WHEN v.seen IS NOT NULL OR (h.checked_at>now()-interval '45 seconds' AND h.failures=0) THEN 'Online'
            ELSE 'Unverified' END,
          'seen',floor(extract(epoch FROM v.seen)*1000),
          'ttl',greatest(0,floor(extract(epoch FROM v.seen+interval '15 seconds'-now())*1000)),
          'total',coalesce(v.total,0),
          'tracked',ARRAY(SELECT p.id=ANY(v.tracked) FROM people p WHERE p.id=ANY(v.people) ORDER BY p.id),
          'photoIds',ARRAY(SELECT (SELECT min(f.id) FROM person_photos f WHERE f.person_id=p.id)
                           FROM people p WHERE p.id=ANY(v.people) ORDER BY p.id),
          'names',ARRAY(SELECT p.name FROM people p WHERE p.id=ANY(v.people) ORDER BY p.id))
         FROM cameras c
         LEFT JOIN building_pins b ON b.camera_id=c.id
         LEFT JOIN camera_health h ON h.camera_id=c.id AND h.revision=c.revision
         LEFT JOIN building_presence v ON v.camera_id=c.id AND v.revision=c.revision
           AND v.pin_version=b.version AND b.level IS NOT NULL AND c.data->>'enabled'='true'
           AND v.seen>now()-interval '15 seconds'
         WHERE coalesce(c.data->>'kind','rtsp')='rtsp' ORDER BY c.id")
        .fetch_all(&s.db).await.map(Json).map_err(db_error)
}

async fn photo(
    State(s): State<App>,
    Path(id): Path<i32>,
) -> Result<([(&'static str, &'static str); 1], Vec<u8>)> {
    let jpeg = sqlx::query_scalar("SELECT jpeg FROM person_photos WHERE id=$1")
        .bind(id)
        .fetch_optional(&s.db)
        .await
        .map_err(db_error)?
        .ok_or(Code::NOT_FOUND)?;
    Ok(([("content-type", "image/jpeg")], jpeg))
}
