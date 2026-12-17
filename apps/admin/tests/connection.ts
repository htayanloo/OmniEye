import test from "node:test";
import assert from "node:assert/strict";
Object.assign(globalThis, { document: { querySelector: () => null } });
const { request, persist, ApiError } = await import("../src/api.ts");

test("RTSP authorization errors do not expire the panel session", async () => {
  for (const status of [422, 502, 504]) {
    globalThis.fetch = async () => new Response(null, { status });
    await assert.rejects(
      request("rtsp/check", "POST", { stream: "rtsp://camera/live" }),
      (error) => error instanceof ApiError && error.status === status,
    );
  }
});

test("camera secrets are separate from the URL and are omitted on ordinary edits", async () => {
  const camera = {
    name: "front",
    kind: "rtsp" as const,
    username: "viewer",
    stream: "rtsp://camera/live",
    enabled: true,
    role: "ورود",
    image: "",
    zones: [],
  };
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  globalThis.fetch = async (input, init) => {
    calls.push({ url: String(input), body: JSON.parse(String(init?.body)) });
    return Response.json({ ...camera, id: 1, revision: 1 });
  };
  const saved = await persist(camera, false, "sample-pass");
  await persist(saved!, false);
  assert.equal(calls[0].url, "/api/cameras");
  assert.equal(calls[0].body.password, "sample-pass");
  assert.equal(calls[0].body.stream, camera.stream);
  assert.equal(calls[1].url, "/api/cameras/1/1");
  assert.ok(!("password" in calls[1].body));
  assert.ok(!("password" in camera));
});
