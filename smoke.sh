#!/bin/sh
set -eu
base=http://127.0.0.1:8080
api() {
  curl -sS --max-time 15 -H 'X-OmniEye: 1' "$@"
}
curl -fsS --max-time 5 "$base/health"
curl -fsS --max-time 5 "$base/" | grep -q "Open console"
page=$(curl -fsS --max-time 5 "$base/console.html")
echo "$page" | grep -q omnieye-api
code() {
  api -o /dev/null -w '%{http_code}' "$@"
}
for endpoint in users me activity alerts archive/policy archive/1; do test "$(code "$base/api/$endpoint")" = 401; done
test "$(code "$base/api/cameras")" = 401
test "$(code "$base/api/cameras/summary")" = 401
test "$(code -X PATCH "$base/api/cameras/1/1")" = 401
test "$(code -H "Host: 192.168.1.20:8080" "$base/")" = 200
test "$(code -H "Host: 192.168.1.20:8080" "$base/api/events")" = 401
test "$(code "$base/api/directory")" = 401
test "$(code "$base/api/people/1/1/status")" = 401
test "$(code "$base/api/events")" = 401
test "$(code -X POST "$base/api/reports")" = 401
test "$(code -X POST "$base/api/archive")" = 401
test "$(code -X POST "$base/api/adjustments")" = 401
test "$(code -X POST "$base/api/adjustments/history")" = 401
test "$(code -X DELETE "$base/api/adjustments/1")" = 401
test "$(code "$base/api/shifts")" = 401
test "$(code -X POST "$base/api/shift-report")" = 401
test "$(code "$base/api/dashboard")" = 401
test "$(code -X POST "$base/api/dashboard/1/1/recognize")" = 401
test "$(code -X POST "$base/api/people")" = 401
test "$(code -X POST "$base/api/groups")" = 401
test "$(code -X POST "$base/api/preview")" = 401
test "$(code -X POST "$base/api/webcam/test")" = 401
test "$(code -H 'Content-Type: application/json' -d '"invalid"' "$base/api/session")" = 401
jar=$(printf '"%s"' "$ADMIN_KEY" | api -f -H 'Content-Type: application/json' -d @- -c - "$base/api/session")
with_session() {
  printf '%s\n' "$jar" | code -b - "$@"
}
test "$(with_session "$base/api/cameras")" = 200
test "$(with_session "$base/api/directory")" = 200
test "$(with_session "$base/api/events")" = 200
test "$(with_session "$base/api/shifts")" = 200
test "$(with_session "$base/api/dashboard")" = 200
test "$(with_session -X DELETE "$base/api/session")" = 204
test "$(with_session "$base/api/cameras")" = 401
echo 'Panel, authentication, logout and database OK'
