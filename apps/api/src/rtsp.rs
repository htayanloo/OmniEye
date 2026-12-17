use super::*;
use aes_gcm::{
    Aes256Gcm, KeyInit, Nonce,
    aead::{Aead, AeadCore, OsRng, Payload},
};

pub(super) fn key(hex: &str) -> Option<Aes256Gcm> {
    if hex.len() != 64 || !hex.is_ascii() {
        return None;
    }
    let mut bytes = [0; 32];
    for (i, b) in bytes.iter_mut().enumerate() {
        *b = u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16).ok()?;
    }
    Aes256Gcm::new_from_slice(&bytes).ok()
}

fn seal(cipher: &Aes256Gcm, stream: &str, password: &str) -> Result<Vec<u8>> {
    let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
    let mut data = nonce.to_vec();
    data.extend(
        cipher
            .encrypt(
                &nonce,
                Payload {
                    msg: password.as_bytes(),
                    aad: stream.as_bytes(),
                },
            )
            .map_err(|_| Code::INTERNAL_SERVER_ERROR)?,
    );
    Ok(data)
}

pub(super) fn open(cipher: &Aes256Gcm, stream: &str, data: &[u8]) -> Result<String> {
    if data.len() < 28 {
        return Err(Code::SERVICE_UNAVAILABLE);
    }
    let (nonce, encrypted) = data.split_at(12);
    let bytes = cipher
        .decrypt(
            Nonce::from_slice(nonce),
            Payload {
                msg: encrypted,
                aad: stream.as_bytes(),
            },
        )
        .map_err(|_| Code::SERVICE_UNAVAILABLE)?;
    String::from_utf8(bytes).map_err(|_| Code::SERVICE_UNAVAILABLE)
}

#[derive(Deserialize)]
pub(super) struct Input {
    #[serde(flatten)]
    pub camera: Camera,
    pub password: Option<String>,
}

#[derive(Deserialize)]
pub(super) struct Check {
    stream: String,
    #[serde(default)]
    username: String,
    password: Option<String>,
}

fn encode(value: &str) -> String {
    let mut out = String::new();
    for b in value.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn address(stream: &str, user: &str, password: Option<&str>) -> Result<String> {
    host(stream)?;
    let Some(password) = password else {
        return if user.is_empty() {
            Ok(stream.into())
        } else {
            Err(Code::UNPROCESSABLE_ENTITY)
        };
    };
    if !valid_name(user)
        || user.contains(':')
        || password.is_empty()
        || password.len() > 512
        || user.chars().chain(password.chars()).any(char::is_control)
    {
        return Err(Code::BAD_REQUEST);
    }
    let (scheme, rest) = stream.split_once("://").ok_or(Code::BAD_REQUEST)?;
    Ok(format!(
        "{}://{}:{}@{}",
        scheme,
        encode(user),
        encode(password),
        rest
    ))
}

pub(super) fn command(
    stream: &str,
    user: &str,
    password: Option<&str>,
    probe: bool,
) -> Result<Command> {
    let url = address(stream, user, password)?;
    let mut cmd = Command::new("ffmpeg");
    cmd.env_clear()
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .stderr(if probe { Stdio::piped() } else { Stdio::null() })
        .args([
            "-nostdin",
            "-loglevel",
            if probe { "error" } else { "quiet" },
            "-protocol_whitelist",
            "rtsp,tcp,tls,rtp",
            "-f",
            "rtsp",
            "-rtsp_transport",
            "tcp",
            "-filter_threads",
            "1",
            "-threads",
            "1",
            "-max_pixels",
            "16777216",
            "-i",
            &url,
            "-an",
        ]);
    Ok(cmd)
}

pub(super) fn single_frame(cmd: &mut Command) {
    cmd.args(mjpeg::SNAPSHOT_ARGS);
}

fn failure(stderr: &[u8]) -> Code {
    let error = String::from_utf8_lossy(stderr).to_ascii_lowercase();
    if error.contains("failed: 401")
        || error.contains("401 unauthorized")
        || error.contains("401 authorization required")
    {
        Code::UNPROCESSABLE_ENTITY
    } else if error.contains("connection refused") {
        Code::FAILED_DEPENDENCY
    } else if error.contains("failed: 404") || error.contains("404 not found") {
        Code::NOT_FOUND
    } else {
        Code::BAD_GATEWAY
    }
}

async fn verify(s: &App, stream: &str, user: &str, password: Option<&str>) -> Result<Vec<u8>> {
    let mut cmd = command(stream, user, password, true)?;
    let _slot = s.slots.try_acquire().map_err(|_| Code::TOO_MANY_REQUESTS)?;
    single_frame(&mut cmd);
    let output = timeout(Duration::from_secs(10), cmd.output())
        .await
        .map_err(|_| Code::GATEWAY_TIMEOUT)?
        .map_err(|_| Code::BAD_GATEWAY)?;
    if !output.status.success()
        || !output.stdout.starts_with(&[255, 216])
        || !output.stdout.ends_with(&[255, 217])
    {
        return Err(failure(&output.stderr));
    }
    Ok(output.stdout)
}

pub(super) async fn check(
    State(s): State<App>,
    Json(p): Json<Check>,
) -> Result<([(&'static str, &'static str); 1], Vec<u8>)> {
    let jpeg = verify(&s, &p.stream, &p.username, p.password.as_deref()).await?;
    Ok(([("content-type", "image/jpeg")], jpeg))
}

// A saved password can only survive edits to the same address and login.
pub(super) async fn prepare(
    s: &App,
    c: &Camera,
    password: Option<&str>,
    existing: Option<(i32, i32)>,
) -> Result<Option<Vec<u8>>> {
    if matches!(c.kind, CameraKind::Webcam) {
        if password.is_some() || !c.username.is_empty() {
            return Err(Code::BAD_REQUEST);
        }
        return Ok(None);
    }
    if let Some((id, rev)) = existing {
        let (stream,user,secret):(String,String,Option<Vec<u8>>)=sqlx::query_as(
            "SELECT data->>'stream',coalesce(data->>'username',''),camera_secret FROM cameras WHERE id=$1 AND revision=$2")
            .bind(id).bind(rev).fetch_one(&s.db).await.map_err(db_error)?;
        if password.is_none() && stream == c.stream && user == c.username {
            return Ok(secret);
        }
    }
    verify(s, &c.stream, &c.username, password).await?;
    password
        .map(|p| seal(&s.camera_key, &c.stream, p))
        .transpose()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn credentials_and_errors() {
        assert_eq!(
            address("rtsp://cam:554/live", "", None).unwrap(),
            "rtsp://cam:554/live"
        );
        assert_eq!(
            address("rtsp://cam/live", "a@b", Some("p:/#%")).unwrap(),
            "rtsp://a%40b:p%3A%2F%23%25@cam/live"
        );
        assert!(address("rtsp://cam/live", "u", None).is_err());
        assert!(address("rtsp://cam/live", "", Some("p")).is_err());
        assert_eq!(
            failure(b"method DESCRIBE failed: 401 Unauthorized"),
            Code::UNPROCESSABLE_ENTITY
        );
        assert_eq!(failure(b"Connection refused"), Code::FAILED_DEPENDENCY);
        assert_eq!(
            failure(b"method DESCRIBE failed: 404 Not Found"),
            Code::NOT_FOUND
        );
        assert_eq!(failure(b"invalid video"), Code::BAD_GATEWAY);
    }
    #[test]
    fn secrets_are_bound_to_stream() {
        let cipher = key(&"ab".repeat(32)).unwrap();
        let data = seal(&cipher, "rtsp://cam/live", "test").unwrap();
        assert_eq!(open(&cipher, "rtsp://cam/live", &data).unwrap(), "test");
        assert!(open(&cipher, "rtsp://other/live", &data).is_err());
    }
}
