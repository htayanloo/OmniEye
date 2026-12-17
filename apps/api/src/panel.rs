use std::net::Ipv4Addr;

pub fn allowed(authority: &str, extra: &str) -> bool {
    let host = match authority.split_once(':') {
        Some((host, port)) if port.parse::<u16>().is_ok() => host,
        Some(_) => return false,
        None => authority,
    };
    !host.is_empty()
        && (host.eq_ignore_ascii_case("localhost")
            || host.parse::<Ipv4Addr>().is_ok()
            || extra
                .split(',')
                .any(|entry| entry.trim().eq_ignore_ascii_case(host)))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn network_access() {
        for host in [
            "localhost",
            "127.0.0.1:8080",
            "192.168.1.20:8080",
            "10.0.0.5",
        ] {
            assert!(allowed(host, ""));
        }
        assert!(allowed("panel.example:8443", "server, PANEL.example"));
        for host in ["", "random.example", "10.0.0.5:bad", "localhost:80:90"] {
            assert!(!allowed(host, ""));
        }
    }
}
