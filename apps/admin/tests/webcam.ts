import test from "node:test";
import assert from "node:assert/strict";
import {
  acquireCamera,
  webcamError,
  recognizeContinuously,
} from "../src/webcam.ts";

test("requests only the selected video device and releases on stop", async () => {
  const controller = new AbortController();
  let stops = 0;
  const stream = {
    getTracks: () => [
      {
        stop() {
          stops++;
        },
      },
    ],
  };
  const devices = {
    async getUserMedia(options: MediaStreamConstraints) {
      assert.deepEqual(options, {
        audio: false,
        video: { deviceId: { exact: "usb" } },
      });
      return stream;
    },
  } as unknown as MediaDevices;
  assert.equal(await acquireCamera(devices, "usb", controller.signal), stream);
  assert.equal(stops, 0);
  controller.abort();
  assert.equal(stops, 1);
});
test("permission granted after leaving the page cannot keep a webcam on", async () => {
  const controller = new AbortController();
  let stopped = false;
  const devices = {
    async getUserMedia(options: MediaStreamConstraints) {
      assert.deepEqual(options, { audio: false, video: true });
      return {
        getTracks: () => [
          {
            stop() {
              stopped = true;
            },
          },
        ],
      };
    },
  } as unknown as MediaDevices;
  const result = acquireCamera(devices, "", controller.signal);
  controller.abort();
  assert.equal(await result, null);
  assert.equal(stopped, true);
});
test("permission failures provide a localized message", () => {
  assert.match(webcamError(new DOMException("", "NotAllowedError")), /Allow/);
  assert.match(webcamError(new DOMException("", "NotFoundError")), /not found/);
});

test("webcam test sends one explicit frame to the authenticated API", async () => {
  Object.assign(globalThis, { document: { querySelector: () => ({}) } });
  const { testWebcam } = await import("../src/api.ts");
  const image = "data:image/jpeg;base64,abc";
  const result = { faces: [], gallery: 0, truncated: false };
  let calls = 0;
  globalThis.fetch = async (path, init) => {
    calls++;
    assert.equal(path, "/api/webcam/test");
    assert.equal(init?.method, "POST");
    assert.equal(new Headers(init?.headers).get("X-OmniEye"), "1");
    assert.deepEqual(JSON.parse(String(init?.body)), { image });
    return Response.json(result);
  };
  assert.deepEqual(
    await testWebcam(image, new AbortController().signal),
    result,
  );
  assert.equal(calls, 1);
});

test("continuous matching pairs responses with frames and limits request rate", async () => {
  const controller = new AbortController();
  const frames: string[] = [];
  let count = 0;
  const started = performance.now();
  await recognizeContinuously(
    controller.signal,
    () => String(++count),
    async (image) => {
      assert.equal(Number(image), frames.length + 1);
      return { gallery: count, faces: [], truncated: false };
    },
    (frame) => {
      assert.equal(frame.image, String(frame.result.gallery));
      frames.push(frame.image);
      if (frames.length === 2) controller.abort();
    },
  );
  assert.deepEqual(frames, ["1", "2"]);
  assert.ok(performance.now() - started >= 480);
});

test("cancelled analysis discards an in-flight reply", async () => {
  const controller = new AbortController();
  await recognizeContinuously(
    controller.signal,
    () => "image",
    async (_, signal) => {
      controller.abort();
      assert.ok(signal.aborted);
      return { gallery: 1, faces: [], truncated: false };
    },
    () => assert.fail("stale result"),
  );
});

test("continuous analysis stops sending on server error", async () => {
  const controller = new AbortController();
  let count = 0;
  await assert.rejects(
    recognizeContinuously(
      controller.signal,
      () => "frame",
      async () => {
        count++;
        throw Error("offline");
      },
      () => assert.fail(),
    ),
    /offline/,
  );
  assert.equal(count, 1);
});
