import test from "node:test";
import assert from "node:assert/strict";

test("login, session expiration and logout", async () => {
  const events = new EventTarget();
  Object.assign(globalThis, {
    document: { querySelector: () => ({}) },
    window: events,
  });
  const { login, cameras, logout } = await import("../src/api.ts");
  let exits = 0;
  events.addEventListener("omnieye-signed-out", () => exits++);
  const requests: Array<[string, RequestInit]> = [];
  let status = 401;
  globalThis.fetch = async (url, options = {}) => {
    requests.push([String(url), options]);
    return new Response(null, { status });
  };
  await assert.rejects(login("bad"));
  assert.equal(exits, 0);
  await assert.rejects(cameras());
  assert.equal(exits, 1);
  status = 204;
  await login("sample");
  await logout();
  assert.equal(exits, 2);
  assert.deepEqual(
    requests.map(([url, options]) => [url, options.method]),
    [
      ["/api/session", "POST"],
      ["/api/cameras", "GET"],
      ["/api/session", "POST"],
      ["/api/session", "DELETE"],
    ],
  );
  assert.equal(requests[2][1].body, JSON.stringify("sample"));
  for (const [, options] of requests)
    assert.equal(new Headers(options.headers).get("x-omnieye"), "1");
});
