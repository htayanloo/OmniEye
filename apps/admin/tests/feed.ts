import test from "node:test";
import assert from "node:assert/strict";
Object.assign(globalThis, { document: { querySelector: () => ({}) } });
const { follow, delay } = await import("../src/feed.ts");
test("bounded reconnect delays", () =>
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 50].map(delay),
    [1, 2, 4, 8, 16, 30, 30],
  ));
test("one request at a time and abort on stop", async () => {
  const control = new AbortController();
  let count = 0;
  globalThis.fetch = async (path, init) => {
    assert.equal(path, "/api/preview");
    assert.equal(init?.method, "POST");
    count++;
    return new Response("frame");
  };
  await follow(
    "rtsp://host/live",
    control.signal,
    () => {
      if (count === 3) control.abort();
    },
    () => assert.fail(),
  );
  assert.equal(count, 3);
});
test("disallowed camera does not retry", async () => {
  globalThis.fetch = async () => new Response(null, { status: 403 });
  let wait = -1;
  await follow(
    "rtsp://host/live",
    new AbortController().signal,
    () => assert.fail(),
    (_, n) => (wait = n),
  );
  assert.equal(wait, 0);
});
test("aborting a retry cancels timer", async () => {
  const control = new AbortController();
  globalThis.fetch = async () => new Response(null, { status: 502 });
  await follow(
    "rtsp://host/live",
    control.signal,
    () => assert.fail(),
    (_, n) => {
      assert.equal(n, 1);
      queueMicrotask(() => control.abort());
    },
  );
});
