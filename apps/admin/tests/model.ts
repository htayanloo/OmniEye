import test from "node:test";
import assert from "node:assert/strict";
import { canPreview, framePoint, rectangle, validStream } from "../src/model.ts";
test("reverse drag and tiny selections", () => {
  assert.deepEqual(rectangle({ x: 1, y: 0.75 }, { x: 0, y: 0.25 }), {
    x: 0,
    y: 0.25,
    width: 1,
    height: 0.5,
  });
  assert.equal(rectangle({ x: 0, y: 0 }, { x: 0, y: 1 }), null);
});
test("stream address excludes credentials and query strings", () => {
  assert.ok(validStream("rtsp://192.168.1.1:554/live"));
  for (const url of [
    "http://example.org",
    "rtsp://",
    "rtsp://a:b@host/live",
    "rtsp://host/live?token=123",
  ])
    assert.ok(!validStream(url));
});
test("preview requires an enabled saved address", () => {
  const camera = {
    kind: "rtsp" as const,
    enabled: true,
    stream: "rtsp://host/live",
    name: "front",
    image: "",
    role: "ورود",
    zones: [],
  };
  const disabled = { ...camera, enabled: false };
  assert.ok(canPreview(camera, camera));
  assert.ok(!canPreview(camera));
  assert.ok(!canPreview(camera, disabled));
  assert.ok(!canPreview(disabled, camera));
  assert.ok(!canPreview({ ...camera, stream: "rtsp://host/second" }, camera));
});
test("local webcams never use the network preview endpoint", () => {
  const local = {
    kind: "webcam" as const,
    enabled: true,
    name: "desk",
    role: "حضور",
    stream: "",
    image: "",
    zones: [],
  };
  assert.equal(canPreview(local, local), false);
});

test("live areas follow the displayed frame and clamp captured drags at its edges", () => {
  for (const [width, height] of [[640, 360], [320, 180], [300, 400]]) {
    const bounds = { left: 35, top: 70, width, height };
    const start = framePoint(bounds, 35 + width * 0.75, 70 + height / 4);
    const end = framePoint(bounds, 12, 100 + height);
    assert.deepEqual(rectangle(start, end), {
      x: 0, y: 0.25, width: 0.75, height: 0.75,
    });
  }
});
