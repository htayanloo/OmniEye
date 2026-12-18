import test from "node:test";
import assert from "node:assert/strict";
import {
  captureCandidate,
  relativePose,
  stableCapture,
  poseProgress,
  type Direction,
} from "../src/pose.ts";

test("only retained photos with a known direction count towards progress", () => {
  const results = new Map<string, Direction>([
    ["a", "front"],
    ["b", "front"],
    ["c", "left"],
    ["d", "multiple"],
    ["e", "unknown"],
  ]);
  assert.deepEqual(
    poseProgress(["a", "b", "c", "d", "e", "pending"], results).remaining,
    ["right", "up", "down", "down_left", "down_right", "far_left", "far_right"],
  );
  assert.deepEqual(poseProgress(["b", "d"], results).remaining, [
    "right",
    "left",
    "up",
    "down", "down_left", "down_right", "far_left", "far_right",
  ]);
  assert.equal(poseProgress([], results).remaining.length, 9);
});

test("capture requires consecutive valid frames and resets on interruptions", () => {
  const stable = stableCapture();
  const face = { x: 0.25, y: 0.2, width: 0.35, height: 0.45 };
  const check = (direction: Direction) =>
    stable(captureCandidate({ ...face, direction }, ["left", "right"]));
  assert.equal(check("left"), false);
  assert.equal(check("right"), false);
  for (const invalid of [
    "none",
    "multiple",
    "unknown",
    "unavailable",
    "front",
  ] as const) {
    assert.equal(check(invalid), false);
    assert.equal(check("right"), false);
  }
  assert.equal(check("right"), true);
  for (const box of [
    { x: 0 },
    { y: 0 },
    { width: 0.05 },
    { height: 0.09 },
    { x: 0.7 },
    { y: 0.8 },
  ]) {
    assert.equal(
      captureCandidate({ ...face, ...box, direction: "left" }, ["left"]),
      undefined,
    );
  }
});

test("nine poses complete the session once, deleting a photo reopens its pose", () => {
  const results = new Map<string, Direction>();
  const photos: string[] = [];
  const stable = stableCapture();
  for (const direction of [
    "down_left", "down_right", "far_left", "far_right",
    "up",
    "front",
    "front",
    "down",
    "right",
    "left",
    "left",
  ] as const) {
    for (let i = 0; i < 4; i++) {
      const { remaining } = poseProgress(photos, results);
      if (
        stable(
          captureCandidate(
            { direction, x: 0.25, y: 0.25, width: 0.4, height: 0.4 },
            remaining,
          ),
        )
      ) {
        const src = String(photos.length);
        photos.push(src);
        results.set(src, direction);
      }
    }
  }
  assert.equal(photos.length, 9);
  assert.deepEqual(poseProgress(photos, results).remaining, []);
  photos.splice(5, 1);
  assert.deepEqual(poseProgress(photos, results).remaining, ["front"]);
});

test("a sustained chin lift relative to a person's front photo can trigger up", () => {
  const ready = stableCapture();
  const face = {
    direction: "front" as const,
    pitchRatio: 0.52,
    x: 0.2,
    y: 0.12,
    width: 0.4,
    height: 0.5,
  };
  assert.equal(relativePose(face).direction, "front");
  assert.equal(relativePose(face, 0.54).direction, "front");
  assert.equal(
    relativePose({ ...face, direction: "right" }, 0.61).direction,
    "right",
  );
  const lifted = relativePose(face, 0.61);
  assert.equal(lifted.direction, "up");
  assert.equal(ready(captureCandidate(lifted, ["up"])), false);
  assert.equal(ready(captureCandidate(lifted, ["up"])), true);
  assert.equal(captureCandidate({ ...lifted, y: 0 }, ["up"]), undefined);
});
