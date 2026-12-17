import test from "node:test";
import assert from "node:assert/strict";
import {
  cameraPage,
  cycleMatches,
  faceSummary,
  type LiveCamera,
} from "../src/dashboardModel.ts";

const cameras: LiveCamera[] = Array.from({ length: 6 }, (_, i) => [
  i + 1,
  1,
  "camera" + i,
  "حضور",
  "rtsp://host/" + i,
]);

test("dashboard respects server limit, four tile cap and camera removal", () => {
  assert.equal(cameraPage({ limit: 32, cameras }, 0).visible.length, 4);
  assert.deepEqual(
    cameraPage({ limit: 2, cameras }, 1).visible,
    cameras.slice(2, 4),
  );
  assert.equal(cameraPage({ limit: 1, cameras }, 0).total, 6);
  assert.deepEqual(cameraPage({ limit: 2, cameras: [] }, 8), {
    page: 0,
    total: 1,
    visible: [],
  });
  assert.deepEqual(
    cameraPage({ limit: 2, cameras }, 9).visible,
    cameras.slice(4),
  );
});

test("matching distinguishes no face, unknown, missing enrollment and a name", () => {
  const face = {
    x: 0,
    y: 0,
    width: 0.4,
    height: 0.3,
    id: 1,
    name: "نمونه",
    score: 0.815,
  };
  const result = { gallery: 1, truncated: false, faces: [face] };
  assert.match(faceSummary(result), /نمونه/);
  assert.match(faceSummary({ ...result, faces: [] }), /No face detected/);
  assert.match(faceSummary({ ...result, gallery: 0 }), /No photos ready/);
  assert.match(
    faceSummary({
      ...result,
      faces: [{ ...face, id: null, name: null, score: null }],
    }),
    /Unknown/,
  );
});

test(
  "round robin skips disconnected feeds and advances after one failure",
  { timeout: 3000 },
  async () => {
    const order: number[] = [];
    const summaries: string[] = [];
    await new Promise<void>((resolve) => {
      const stop = cycleMatches(
        cameras.slice(0, 3),
        (id) => id !== 2,
        async ([id]) => {
          order.push(id);
          if (id === 1) throw Error("busy");
          return "ok";
        },
        (_, text) => {
          summaries.push(text);
          if (summaries.length === 2) {
            stop();
            resolve();
          }
        },
      );
    });
    assert.deepEqual(order, [1, 3]);
    assert.deepEqual(summaries, ["Recognition unavailable", "ok"]);
  },
);

test("leaving dashboard cancels in-flight match and ignores stale result", async () => {
  let seen: AbortSignal | undefined;
  let displayed = false;
  const stop = cycleMatches(
    cameras,
    () => true,
    async (_, signal) => {
      seen = signal;
      return "late";
    },
    () => {
      displayed = true;
    },
  );
  stop();
  await Promise.resolve();
  assert.equal(seen?.aborted, true);
  assert.equal(displayed, false);
});

import { recentFaces, sightings } from "../src/dashboardModel.ts";
test("monitor keeps camera, identity and image together and limits history", () => {
  const face = {
    x: 0,
    y: 0,
    width: 0.3,
    height: 0.3,
    id: 1,
    name: "Ali",
    score: 0.8,
    portrait: "a",
  };
  const frame = {
    gallery: 1,
    truncated: false,
    faces: [
      face,
      { ...face, id: null, name: null, score: null, portrait: "b" },
    ],
  };
  const batch = sightings(cameras[0], frame, 1000);
  assert.deepEqual(
    batch.map((x) => [x.name, x.photo]),
    [
      ["Ali", "a"],
      [null, "b"],
    ],
  );
  assert.equal(
    recentFaces(batch, sightings(cameras[0], frame, 2000)).length,
    3,
  );
  assert.equal(
    recentFaces(batch, sightings(cameras[1], frame, 2000)).length,
    4,
  );
  assert.equal(
    recentFaces(batch, sightings(cameras[0], frame, 12000)).length,
    4,
  );
  assert.equal(recentFaces(Array(32).fill(batch[1]), batch).length, 30);
  assert.equal(
    sightings(cameras[0], { ...frame, gallery: 0 }, 3000)[1].gallery,
    false,
  );
});

test("monitor layouts respect both the selected count and server capacity", () => {
  const data = {
    limit: 32,
    cameras: Array.from({ length: 18 }, (_, i): LiveCamera => [
      i + 1,
      1,
      "cam",
      "حضور",
      "rtsp://test",
    ]),
  };
  for (const size of [1, 4, 9, 16]) {
    const first = cameraPage(data, 0, size);
    assert.equal(first.visible.length, size);
    assert.equal(first.total, Math.ceil(18 / size));
    assert.equal(cameraPage(data, 1, size).visible[0][0], size + 1);
  }
  assert.equal(cameraPage({ ...data, limit: 6 }, 0, 16).visible.length, 6);
  assert.equal(cameraPage(data, 0, 32).visible.length, 16);
});

test("one photo per continuous unknown track, scoped to a camera", () => {
  function sample(track: string, photo: string, at: number, camera = cameras[0]) {
    const face = {
      x: 0, y: 0, width: .3, height: .3,
      name: null, id: null, score: null, track, portrait: photo,
    };
    return sightings(camera, { gallery: 0, faces: [face], truncated: false }, at);
  }
  let history = sample("1", "first", 0);
  history = recentFaces(history, sample("1", "repeat", 90000));
  assert.deepEqual(history.map(x => x.photo), ["first"]);
  history = recentFaces(history, [
    ...sample("1", "repeat", 91000),
    ...sample("2", "another face", 91000),
  ]);
  history = recentFaces(history, sample("1", "other camera", 92000, cameras[1]));
  history = recentFaces(history, sample("3", "return visit", 160000));
  assert.deepEqual(history.map(x => x.photo), [
    "return visit", "other camera", "another face", "first",
  ]);
});
