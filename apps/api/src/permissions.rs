pub fn allows(role: &str, method: &str, path: &str) -> bool {
    if role == "admin" {
        return true;
    }
    if !matches!(role, "attendance" | "viewer") {
        return false;
    }
    if matches!(
        (method, path),
        (
            "GET",
            "/api/alerts" | "/api/me" | "/api/events" | "/api/directory"
        ) | ("POST", "/api/reports" | "/api/shift-report")
    ) {
        return true;
    }
    role == "attendance"
        && (matches!(
            (method, path),
            ("GET" | "POST", "/api/shifts")
                | ("POST", "/api/adjustments" | "/api/adjustments/history")
        ) || matches!(
            (method, path.split('/').collect::<Vec<_>>().as_slice()),
            ("PUT" | "DELETE", ["", "api", "shifts", _, _])
                | ("DELETE", ["", "api", "adjustments", _])
        ))
}
pub fn mutation(method: &str, path: &str) -> bool {
    matches!(method, "POST" | "PUT" | "PATCH" | "DELETE")
        && matches!(
            path.split('/').nth(2),
            Some(
                "dashboard"
                    | "archive"
                    | "users"
                    | "cameras"
                    | "building"
                    | "people"
                    | "groups"
                    | "shifts"
                    | "adjustments"
            )
        )
        && path != "/api/adjustments/history"
        && (method == "DELETE" || !path.starts_with("/api/dashboard/"))
        && path != "/api/archive"
}
#[test]
fn roles() {
    for role in ["attendance", "viewer"] {
        for path in [
            "/api/cameras",
            "/api/people/1/1",
            "/api/users",
            "/api/activity",
            "/api/archive/1",
            "/api/dashboard",
            "/api/desks",
            "/api/building",
            "/api/resources",
        ] {
            assert!(!allows(role, "GET", path))
        }
        assert!(!allows(role, "DELETE", "/api/dashboard/1/1/scene"));
        assert!(allows(role, "POST", "/api/reports"));
        assert!(allows(role, "GET", "/api/alerts"));
        assert_eq!(
            allows(role, "DELETE", "/api/adjustments/2"),
            role == "attendance"
        );
        assert_eq!(allows(role, "PUT", "/api/shifts/1/2"), role == "attendance");
    }
    assert!(mutation("DELETE", "/api/dashboard/1/1/scene"));
    assert!(!mutation("POST", "/api/dashboard/1/1/recognize"));
    assert!(!mutation("POST", "/api/adjustments/history"));
    assert!(mutation("PATCH", "/api/cameras/3/1"));
    assert!(mutation("PUT", "/api/users/1/2"));
}
