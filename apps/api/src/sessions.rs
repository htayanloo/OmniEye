use std::{
    collections::VecDeque,
    io::{self, Read},
    time::{Duration, Instant},
};

pub const TTL: u64 = 8 * 3600;
const LIMIT: usize = 32;
#[derive(Default)]
pub struct Sessions(VecDeque<(String, Instant, (i32, i32))>);

pub fn random_key() -> io::Result<String> {
    let mut bytes = [0u8; 32];
    std::fs::File::open("/dev/urandom")?.read_exact(&mut bytes)?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}
impl Sessions {
    pub fn issue(&mut self, now: Instant, actor: (i32, i32)) -> io::Result<String> {
        let token = random_key()?;
        if self.0.len() >= LIMIT {
            self.0.pop_front();
        }
        self.0
            .push_back((token.clone(), now + Duration::from_secs(TTL), actor));
        Ok(token)
    }
    pub fn actor(&self, token: &str, now: Instant) -> Option<(i32, i32)> {
        self.0
            .iter()
            .find(|(t, end, _)| t == token && *end > now)
            .map(|row| row.2)
    }
    #[cfg(test)]
    pub fn valid(&self, token: &str, now: Instant) -> bool {
        self.actor(token, now).is_some()
    }
    pub fn revoke(&mut self, token: &str) {
        self.0.retain(|(t, ..)| t != token);
    }
}

pub fn cookie(header: &str) -> Option<&str> {
    header
        .split(';')
        .find_map(|part| part.trim().strip_prefix("omnieye_session="))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn expiry_and_logout() {
        let mut sessions = Sessions::default();
        let now = Instant::now();
        let a = sessions.issue(now, (5, 2)).unwrap();
        let b = sessions.issue(now, (5, 2)).unwrap();
        assert_ne!(a, b);
        assert_eq!(sessions.actor(&a, now), Some((5, 2)));
        assert!(sessions.valid(&a, now));
        assert!(!sessions.valid(&a, now + Duration::from_secs(TTL)));
        sessions.revoke(&a);
        assert!(!sessions.valid(&a, now));
        assert!(sessions.valid(&b, now));
    }
    #[test]
    fn bounded() {
        let mut sessions = Sessions::default();
        let now = Instant::now();
        let first = sessions.issue(now, (5, 2)).unwrap();
        for _ in 0..LIMIT {
            sessions.issue(now, (5, 2)).unwrap();
        }
        assert!(!sessions.valid(&first, now));
        assert_eq!(sessions.0.len(), LIMIT);
    }
    #[test]
    fn exact_cookie_name() {
        assert_eq!(cookie("other=1; omnieye_session=abc; theme=x"), Some("abc"));
        assert_eq!(cookie("not_omnieye_session=abc"), None);
    }
}
