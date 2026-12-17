import test from "node:test";
import assert from "node:assert/strict";
import { privateAddress, localRange } from "../src/discovery.ts";
import { validStream } from "../src/model.ts";
test("camera discovery uses a private address and optional ONVIF port", () => {
  assert.deepEqual(privateAddress("192.168.1.20:8080"), {
    ip: "192.168.1.20",
    port: 8080,
  });
  for (const input of [
    "127.0.0.1",
    "localhost",
    "172.32.0.1",
    "192.168.0.1:0",
    "10.0.0.1:65536",
    "10.1.2.999",
    "rtsp://10.0.0.2/live",
  ])
    assert.equal(privateAddress(input), undefined);
  assert.ok(localRange("10.0.0.0", "10.0.0.255"));
  assert.ok(!localRange("10.0.0.0", "10.0.1.0"));
  assert.ok(!localRange("10.0.0.5", "10.0.0.2"));
});
test("camera profiles allow numeric channel parameters without embedded secrets", () => {
  assert.ok(
    validStream("rtsp://10.1.1.8:554/cam/realmonitor?channel=1&subtype=0"),
  );
  assert.ok(!validStream("rtsp://10.1.1.8/live?channel=1&password=hidden"));
});
