use super::{App, Code, Probe, Result, mjpeg::Decoder, source};
use axum::{Json, body::Bytes, extract::State};
use std::{
    collections::HashMap,
    process::Stdio,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::{io::AsyncReadExt, sync::watch, time::timeout};

type Feed = watch::Receiver<Option<(Instant, Bytes)>>;
#[derive(Clone, Default)]
pub struct Pool(Arc<Mutex<HashMap<String, (Feed, Instant)>>>);

impl Pool {
    pub(super) async fn next_existing(&self, stream: &str) -> Result<Bytes> {
        let rx = {
            let feeds = self.0.lock().map_err(|_| Code::INTERNAL_SERVER_ERROR)?;
            feeds.get(stream).ok_or(Code::TOO_MANY_REQUESTS)?.0.clone()
        };
        next_frame(rx).await
    }

    pub(super) fn latest(&self, stream: &str) -> Result<Bytes> {
        let feeds = self.0.lock().map_err(|_| Code::INTERNAL_SERVER_ERROR)?;
        let (rx, _) = feeds.get(stream).ok_or(Code::SERVICE_UNAVAILABLE)?;
        let frame = rx.borrow();
        frame
            .as_ref()
            .filter(|(at, _)| at.elapsed() < Duration::from_secs(2))
            .map(|(_, bytes)| bytes.clone())
            .ok_or(Code::SERVICE_UNAVAILABLE)
    }
}

fn subscribe(
    s: &App,
    stream: &str,
    mut command: tokio::process::Command,
    mut access: super::Permit,
) -> Result<Feed> {
    let mut feeds = s
        .previews
        .0
        .lock()
        .map_err(|_| Code::INTERNAL_SERVER_ERROR)?;
    if let Some((rx, last)) = feeds.get_mut(stream) {
        *last = Instant::now();
        return Ok(rx.clone());
    }
    let permit = s
        .slots
        .clone()
        .try_acquire_owned()
        .map_err(|_| Code::TOO_MANY_REQUESTS)?;
    let mut child = command
        .args(super::mjpeg::LIVE_ARGS)
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|_| Code::BAD_GATEWAY)?;
    let mut out = child.stdout.take().ok_or(Code::BAD_GATEWAY)?;
    let (tx, rx) = watch::channel(None);
    feeds.insert(stream.to_owned(), (rx.clone(), Instant::now()));
    let pool = s.previews.clone();
    let key = stream.to_owned();
    tokio::spawn(async move {
        let mut decoder = Decoder::default();
        let mut buf = [0; 16384];
        loop {
            let next = tokio::select! {
                biased;
                _ = access.revoked() => break,
                result = timeout(Duration::from_secs(10), async {
                loop {
                    let n = out.read(&mut buf).await.ok()?;
                    if n == 0 {
                        return None;
                    }
                    if let Some(frame) = decoder.push(&buf[..n]).ok()? {
                        return Some(frame);
                    }
                }
            }) => result,
            };
            let Ok(Some(frame)) = next else { break };
            let active = pool.0.lock().ok().is_some_and(|feeds| {
                feeds
                    .get(&key)
                    .is_some_and(|(_, last)| last.elapsed() < Duration::from_secs(4))
            });
            if !active && tx.receiver_count() <= 1 {
                break;
            }
            tx.send_replace(Some((Instant::now(), Bytes::from(frame))));
        }
        let _ = child.kill().await;
        if let Ok(mut feeds) = pool.0.lock() {
            feeds.remove(&key);
        }
        drop(permit);
    });
    Ok(rx)
}

pub async fn frame(
    State(s): State<App>,
    Json(p): Json<Probe>,
) -> Result<([(&'static str, &'static str); 1], Bytes)> {
    let (cmd, access) = source(&s, &p.stream).await?;
    let rx = subscribe(&s, &p.stream, cmd, access)?;
    let bytes = next_frame(rx).await?;
    Ok(([("content-type", "image/jpeg")], bytes))
}

async fn next_frame(mut rx: Feed) -> Result<Bytes> {
    // Always await a fresh frame, even when reusing an existing decoder.
    rx.borrow_and_update();
    timeout(Duration::from_secs(11), rx.changed())
        .await
        .map_err(|_| Code::GATEWAY_TIMEOUT)?
        .map_err(|_| Code::BAD_GATEWAY)?;
    let (_, bytes) = rx.borrow().clone().ok_or(Code::BAD_GATEWAY)?;
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn snapshot_waits_for_next_frame_without_spawning() {
        let pool = Pool::default();
        assert_eq!(
            pool.next_existing("missing").await.unwrap_err(),
            Code::TOO_MANY_REQUESTS
        );
        let (tx, rx) = watch::channel(Some((Instant::now(), Bytes::from_static(b"old"))));
        pool.0
            .lock()
            .unwrap()
            .insert("a".into(), (rx, Instant::now()));
        let (result, ()) = tokio::join!(biased; pool.next_existing("a"), async {
            tx.send_replace(Some((Instant::now(),Bytes::from_static(b"fresh"))));
        });
        assert_eq!(&result.unwrap()[..], b"fresh");
    }
    #[test]
    fn only_recent_frames_from_the_requested_camera() {
        let pool = Pool::default();
        let (tx, rx) = watch::channel(None);
        let now = Instant::now();
        pool.0.lock().unwrap().insert("a".into(), (rx, now));
        assert!(pool.latest("a").is_err());
        tx.send_replace(Some((
            now - Duration::from_secs(3),
            Bytes::from_static(b"old"),
        )));
        assert!(pool.latest("a").is_err());
        tx.send_replace(Some((Instant::now(), Bytes::from_static(b"new"))));
        assert_eq!(&pool.latest("a").unwrap()[..], b"new");
        assert!(pool.latest("b").is_err());
    }
}
