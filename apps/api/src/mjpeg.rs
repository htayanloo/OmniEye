// FFmpeg's mpjpeg muxer emits one Content-length per JPEG and CRLF boundaries.
const MAX_HEADER: usize = 512;
pub(crate) const MAX_FRAME: usize = 16 * 1024 * 1024;
// Keep the source dimensions for both the live feed and single-frame capture.
pub(crate) const LIVE_ARGS: &[&str] = &[
    "-vf", "fps=4", "-threads", "1", "-c:v", "mjpeg", "-q:v", "2", "-f", "mpjpeg", "pipe:1",
];
pub(crate) const SNAPSHOT_ARGS: &[&str] = &[
    "-frames:v",
    "1",
    "-threads",
    "1",
    "-c:v",
    "mjpeg",
    "-q:v",
    "2",
    "-f",
    "image2pipe",
    "pipe:1",
];
#[derive(Default)]
pub struct Decoder {
    header: Vec<u8>,
    frame: Vec<u8>,
    remaining: usize,
}
impl Decoder {
    pub fn push(&mut self, mut input: &[u8]) -> Result<Option<Vec<u8>>, ()> {
        let mut latest = None;
        while !input.is_empty() {
            if self.remaining == 0 {
                self.header.push(input[0]);
                input = &input[1..];
                if self.header.len() > MAX_HEADER {
                    return Err(());
                }
                if self.header.ends_with(b"\r\n\r\n") {
                    let text = std::str::from_utf8(&self.header).map_err(|_| ())?;
                    let n = text
                        .lines()
                        .filter_map(|line| line.split_once(':'))
                        .find(|(k, _)| k.eq_ignore_ascii_case("Content-length"))
                        .and_then(|(_, v)| v.trim().parse::<usize>().ok())
                        .ok_or(())?;
                    if !(4..=MAX_FRAME).contains(&n) {
                        return Err(());
                    }
                    self.remaining = n;
                    self.frame = Vec::with_capacity(n);
                    self.header.clear();
                }
            } else {
                let count = input.len().min(self.remaining);
                self.frame.extend_from_slice(&input[..count]);
                input = &input[count..];
                self.remaining -= count;
                if self.remaining == 0 {
                    if !self.frame.starts_with(&[255, 216]) || !self.frame.ends_with(&[255, 217]) {
                        return Err(());
                    }
                    latest = Some(std::mem::take(&mut self.frame));
                }
            }
        }
        Ok(latest)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn arbitrary_chunks() {
        let input=b"--ffmpeg\r\nContent-length: 5\r\n\r\n\xff\xd8a\xff\xd9\r\n--ffmpeg\r\nContent-Length: 5\r\n\r\n\xff\xd8b\xff\xd9";
        for size in 1..=input.len() {
            let mut d = Decoder::default();
            let last = input
                .chunks(size)
                .filter_map(|c| d.push(c).unwrap())
                .last()
                .unwrap();
            assert_eq!(last, b"\xff\xd8b\xff\xd9");
        }
    }
    #[test]
    fn rejects_invalid_input() {
        for input in [
            &b"Content-length: 99999999\r\n\r\n"[..],
            b"Content-length: 4\r\n\r\nnope",
            &[1; MAX_HEADER + 1],
        ] {
            assert!(Decoder::default().push(input).is_err());
        }
    }
}

#[test]
#[ignore = "requires FFmpeg; run by ./omni test"]
fn ffmpeg_fixture() {
    use std::process::Command;
    for (width, height) in [(640, 360), (1920, 1080), (3840, 2160)] {
        for args in [LIVE_ARGS, SNAPSHOT_ARGS] {
            let output = Command::new("ffmpeg")
                .args([
                    "-nostdin",
                    "-loglevel",
                    "error",
                    "-filter_threads",
                    "1",
                    "-f",
                    "lavfi",
                    "-i",
                    &format!("testsrc2=size={width}x{height}:rate=4:duration=1"),
                ])
                .args(args)
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            let jpeg = if args == LIVE_ARGS {
                let mut decoder = Decoder::default();
                let frames: Vec<_> = output
                    .stdout
                    .chunks(1024)
                    .filter_map(|chunk| decoder.push(chunk).unwrap())
                    .collect();
                assert_eq!(frames.len(), 4);
                frames.into_iter().last().unwrap()
            } else {
                output.stdout
            };
            let sof = jpeg.windows(2).position(|w| w == [255, 192]).unwrap();
            assert_eq!(u16::from_be_bytes([jpeg[sof + 5], jpeg[sof + 6]]), height);
            assert_eq!(u16::from_be_bytes([jpeg[sof + 7], jpeg[sof + 8]]), width);
        }
    }
}
