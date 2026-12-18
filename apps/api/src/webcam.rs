use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::Child,
    sync::Mutex as AsyncMutex,
    time::sleep,
};

#[derive(Deserialize)]
pub(super) struct Frame {
    image: String,
}

#[derive(Clone, Default)]
pub(super) struct Pool(Arc<AsyncMutex<Option<Worker>>>);

#[derive(Clone, Copy)]
pub(super) struct CameraMode {
    pub id: i32,
    pub revision: i32,
    pub objects: bool,
    pub faces: bool,
    pub track_people: bool,
}

struct Worker {
    child: Child,
    last_used: Instant,
}

impl Worker {
    fn start(pool: Pool) -> std::io::Result<Self> {
        let child = Command::new("/usr/local/bin/python")
            .current_dir("/encoder")
            .arg("webcam.py")
            .env_remove("ADMIN_KEY")
            .kill_on_drop(true)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()?;
        let pid = child.id();
        tokio::spawn(async move {
            let idle = Duration::from_secs(60);
            let mut remaining = idle;
            loop {
                sleep(remaining).await;
                let mut slot = pool.0.lock().await;
                let Some(worker) = slot.as_ref() else { return };
                if worker.child.id() != pid {
                    return;
                }
                remaining = idle.saturating_sub(worker.last_used.elapsed());
                if remaining.is_zero() {
                    *slot = None;
                    return;
                }
            }
        });
        Ok(Self {
            child,
            last_used: Instant::now(),
        })
    }

    // One length-prefixed JPEG in, one length-prefixed JSON response out.
    async fn exchange(
        &mut self,
        jpeg: &[u8],
        thumbnails: bool,
        pose_only: bool,
        camera: Option<CameraMode>,
    ) -> std::io::Result<Vec<u8>> {
        let pipe = self
            .child
            .stdin
            .as_mut()
            .ok_or_else(|| std::io::Error::other("missing stdin"))?;
        // Bit 31 requests face thumbnails for monitoring. Bit 30 skips identity matching.
        let header = jpeg.len() as u32 | ((thumbnails as u32) << 31) | ((pose_only as u32) << 30);
        // Bit 29 prefixes dashboard JPEGs with camera ID and revision.
        let mode = camera.map_or(0, |c| {
            (1 << 29)
                | ((c.objects as u32) << 28)
                | ((!c.faces as u32) << 27)
                | ((c.track_people as u32) << 26)
        });
        pipe.write_u32(header | mode).await?;
        if let Some(c) = camera {
            pipe.write_i32(c.id).await?;
            pipe.write_i32(c.revision).await?;
        }
        pipe.write_all(jpeg).await?;
        pipe.flush().await?;
        let output = self
            .child
            .stdout
            .as_mut()
            .ok_or_else(|| std::io::Error::other("missing stdout"))?;
        let size = output.read_u32().await? as usize;
        if size > (if thumbnails { 512 * 1024 } else { 65536 }) {
            return Err(std::io::Error::other("oversized response"));
        }
        let mut bytes = vec![0; size];
        output.read_exact(&mut bytes).await?;
        Ok(bytes)
    }
}

pub(super) async fn inspect(
    State(s): State<App>,
    Json(frame): Json<Frame>,
) -> Result<([(&'static str, &'static str); 1], Vec<u8>)> {
    process(&s, &decode(frame)?, false, false, None).await
}

pub(super) async fn pose(
    State(s): State<App>,
    Json(frame): Json<Frame>,
) -> Result<([(&'static str, &'static str); 1], Vec<u8>)> {
    process(&s, &decode(frame)?, false, true, None).await
}

fn decode(frame: Frame) -> Result<Vec<u8>> {
    let payload = frame
        .image
        .strip_prefix("data:image/jpeg;base64,")
        .ok_or(Code::BAD_REQUEST)?;
    STANDARD.decode(payload).map_err(|_| Code::BAD_REQUEST)
}

pub(super) async fn analyze(
    s: &App,
    jpeg: &[u8],
    thumbnails: bool,
    camera: CameraMode,
) -> Result<([(&'static str, &'static str); 1], Vec<u8>)> {
    process(s, jpeg, thumbnails, false, Some(camera)).await
}

async fn process(
    s: &App,
    jpeg: &[u8],
    thumbnails: bool,
    pose_only: bool,
    camera: Option<CameraMode>,
) -> Result<([(&'static str, &'static str); 1], Vec<u8>)> {
    let mut slot = s.webcam.0.try_lock().map_err(|_| Code::TOO_MANY_REQUESTS)?;
    if !jpeg.starts_with(&[0xff, 0xd8, 0xff]) || jpeg.len() > mjpeg::MAX_FRAME {
        return Err(Code::BAD_REQUEST);
    }
    // Dropping an interrupted exchange must kill its process, so a stale reply
    // can never be served to a different request.
    let mut worker = match slot.take() {
        Some(worker) => worker,
        None => Worker::start(s.webcam.clone()).map_err(|_| Code::SERVICE_UNAVAILABLE)?,
    };
    let bytes = timeout(
        Duration::from_secs(12),
        worker.exchange(jpeg, thumbnails, pose_only, camera),
    )
    .await
    .map_err(|_| Code::GATEWAY_TIMEOUT)?
    .map_err(|_| Code::SERVICE_UNAVAILABLE)?;
    worker.last_used = Instant::now();
    *slot = Some(worker);
    if bytes.is_empty() {
        return Err(Code::BAD_REQUEST);
    }
    Ok(([("content-type", "application/json")], bytes))
}
