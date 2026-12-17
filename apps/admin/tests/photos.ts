import test from "node:test";
import assert from "node:assert/strict";
import { appendPhotos, photoCameras } from "../src/photos.ts";

test("prepare two photos, reject duplicates and cap the batch without changing existing photos", async () => {
  let closed = 0;
  Object.assign(globalThis, {
    createImageBitmap: async (file: File) => ({
      width: 1600,
      height: 800,
      name: file.name,
      close() {
        closed++;
      },
    }),
    document: {
      createElement() {
        let name = "";
        return {
          width: 0,
          height: 0,
          getContext: () => ({
            drawImage(bitmap: { name: string }) {
              name = bitmap.name;
            },
          }),
          toDataURL(type: string) {
            assert.equal(type, "image/jpeg");
            assert.deepEqual([this.width, this.height], [768, 384]);
            return name;
          },
        };
      },
    },
  });
  const files = ["one", "two"].map(
    (name) => new File([], name, { type: "image/png" }),
  );
  const result = await appendPhotos([], files);
  assert.deepEqual(result, ["one", "two"]);
  await assert.rejects(appendPhotos(result, files), /Duplicate/);
  await assert.rejects(
    appendPhotos(result, [...files, ...files, ...files]),
    /six/,
  );
  await assert.rejects(appendPhotos(result, [new File([], "bad")]), /JPEG/);
  assert.deepEqual(result, ["one", "two"]);
  assert.equal(closed, 3);
});

test("six uploads or a mix of webcam, RTSP and files share the same limit", async () => {
  const decoded: Blob[] = [];
  Object.assign(globalThis, {
    createImageBitmap: async (blob: Blob) => {
      decoded.push(blob);
      return { width: 1200, height: 800, value: await blob.text(), close() {} };
    },
    document: {
      createElement() {
        let captured = "";
        return {
          width: 0,
          height: 0,
          getContext: () => ({
            drawImage(source: { value: string }) {
              captured = source.value;
            },
          }),
          toDataURL() {
            assert.deepEqual([this.width, this.height], [768, 512]);
            return "data:image/jpeg;base64," + captured;
          },
        };
      },
    },
  });
  const files = Array.from(
    { length: 6 },
    (_, i) => new File([String(i)], "photo.png", { type: "image/png" }),
  );
  assert.equal((await appendPhotos([], files)).length, 6);
  const local = {
    videoWidth: 1200,
    videoHeight: 800,
    value: "webcam",
  } as unknown as HTMLVideoElement;
  const remote = new Blob(["network"], { type: "image/jpeg" });
  const one = await appendPhotos([], [local]);
  assert.equal(decoded.length, 6);
  const two = await appendPhotos(one, [remote]);
  assert.equal(decoded[6], remote);
  assert.deepEqual(two, [
    "data:image/jpeg;base64,webcam",
    "data:image/jpeg;base64,network",
  ]);
  await assert.rejects(appendPhotos(two, [local]), /Duplicate/);
  const full = await appendPhotos(two, files.slice(0, 4));
  assert.equal(full.length, 6);
  await assert.rejects(appendPhotos(full, [files[4]]), /six/);
  const swapped = await appendPhotos(full.slice(1), [local]);
  assert.equal(swapped[5], one[0]);
  assert.equal(full[0], one[0]);
  await assert.rejects(
    appendPhotos([], [{ videoWidth: 0, videoHeight: 0 } as HTMLVideoElement]),
    /received/,
  );
});

test("only enabled network cameras are available as RTSP photo sources", () => {
  const camera = {
    id: 1,
    kind: "rtsp" as const,
    enabled: true,
    name: "desk",
    role: "حضور",
    zones: [],
    image: "",
    stream: "rtsp://host/live",
  };
  assert.deepEqual(
    photoCameras([
      camera,
      { ...camera, id: 2, enabled: false },
      { ...camera, id: 3, kind: "webcam", stream: "" },
    ]),
    [camera],
  );
});
