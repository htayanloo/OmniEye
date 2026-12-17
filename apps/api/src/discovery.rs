use super::*;
use std::net::Ipv4Addr;
use tokio::io::AsyncWriteExt;

#[derive(Deserialize, Serialize)]
pub(super) struct Discovery {
    ip: Ipv4Addr,
    end: Option<Ipv4Addr>,
    port: Option<u16>,
    username: Option<String>,
    password: Option<String>,
}

impl Discovery {
    fn valid(&self) -> bool {
        let end = self.end.unwrap_or(self.ip);
        self.ip.is_private()
            && end.is_private()
            && matches!(
                u32::from(end).checked_sub(u32::from(self.ip)),
                Some(0..=255)
            )
            && self.port != Some(0)
            && self.username.as_ref().is_none_or(|u| valid_name(u))
            && self
                .password
                .as_ref()
                .is_none_or(|p| !p.is_empty() && p.len() <= 512)
            && self.username.is_some() == self.password.is_some()
            && (self.end.is_none() || self.username.is_none())
    }
}

pub(super) async fn lookup(Json(input): Json<Discovery>) -> Result<Json<serde_json::Value>> {
    static LIMIT: Semaphore = Semaphore::const_new(2);
    if !input.valid() {
        return Err(Code::BAD_REQUEST);
    }
    let _slot = LIMIT.try_acquire().map_err(|_| Code::TOO_MANY_REQUESTS)?;
    let payload = serde_json::to_vec(&input).map_err(|_| Code::BAD_REQUEST)?;
    let mut child = Command::new("/usr/local/bin/python")
        .args(["-I", "/encoder/discovery.py"])
        .env_clear()
        .kill_on_drop(true)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| Code::SERVICE_UNAVAILABLE)?;
    child
        .stdin
        .take()
        .ok_or(Code::SERVICE_UNAVAILABLE)?
        .write_all(&payload)
        .await
        .map_err(|_| Code::BAD_GATEWAY)?;
    let output = timeout(Duration::from_secs(12), child.wait_with_output())
        .await
        .map_err(|_| Code::GATEWAY_TIMEOUT)?
        .map_err(|_| Code::BAD_GATEWAY)?;
    if !output.status.success() {
        return Err(Code::BAD_GATEWAY);
    }
    let mut result: serde_json::Value =
        serde_json::from_slice(&output.stdout).map_err(|_| Code::BAD_GATEWAY)?;
    if let Some(streams) = result.get_mut("streams").and_then(|v| v.as_array_mut()) {
        let ip = input.ip.to_string();
        streams.retain(|v| v.as_str().is_some_and(|s| host(s).is_ok_and(|h| h == ip)));
    }
    Ok(Json(result))
}
