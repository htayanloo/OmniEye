import test from "node:test";
import assert from "node:assert/strict";
import { displayedPort, streamPaths, type Device } from "../src/discovery.ts";
import type { Camera } from "../src/model.ts";
Object.assign(globalThis, { document: { querySelector: () => null } });
const { checkVideo, resolvePorts, importBatch, registeredHosts } =
  await import("../src/cameraImport.ts");
const a = { ip: "192.168.1.11", port: 8080 };
const b = { ip: "192.168.1.12", port: 80 };
const c = { ip: "192.168.1.13", port: 80 };
test("port discovery keeps the RTSP settings separate for every camera", async () => {
  const devices: Device[] = [];
  globalThis.fetch = async (_, init) => {
    const { ip } = JSON.parse(String(init?.body));
    if (ip === a.ip)
      return Response.json({ streams: ["rtsp://192.168.1.11:8554/main"] });
    if (ip === b.ip)
      return Response.json({
        rtspPort: 10554,
        streams: ["rtsp://192.168.1.12/live"],
      });
    return Response.json({ auth: true });
  };
  await resolvePorts([a, b, c], new AbortController().signal, (d) =>
    devices.push(d),
  );
  devices.sort((x, y) => x.ip.localeCompare(y.ip));
  assert.deepEqual(devices.map(displayedPort), [8554, 10554, undefined]);
  assert.deepEqual(streamPaths(b.ip, devices[1].profile!), [
    "rtsp://192.168.1.12:10554/live",
  ]);
  assert.deepEqual(streamPaths(b.ip, { rtspPort: 8555 }), [
    "rtsp://192.168.1.12:8555/",
  ]);
  assert.equal(
    displayedPort({
      ...a,
      profile: { streams: ["rtsp://192.168.1.12:4444/live"] },
    }),
    undefined,
  );
});
test("batch continues after login requirement, uses discovered ports and only saves successful cameras", async () => {
  const saved: Camera[] = [];
  const messages: string[] = [];
  globalThis.fetch = async (url, init) => {
    assert.equal(url, "/api/cameras");
    const body = JSON.parse(String(init?.body));
    if (body.stream.includes(b.ip)) return new Response(null, { status: 422 });
    return Response.json({ ...body, id: saved.length + 1, revision: 1 });
  };
  const devices = [a, b, c].map((item, i) => ({
    ...item,
    profile: { rtspPort: 8554 + i },
  }));
  const result = await importBatch(
    devices,
    "ورود",
    {},
    new AbortController().signal,
    (_, state) => messages.push(state.state),
    (cam) => saved.push(cam),
  );
  assert.deepEqual(result, { added: 2, failed: 1 });
  assert.deepEqual(messages, [
    "checking",
    "added",
    "checking",
    "login",
    "checking",
    "added",
  ]);
  assert.deepEqual(
    saved.map((cam) => cam.stream),
    ["rtsp://192.168.1.11:8554/", "rtsp://192.168.1.13:8556/"],
  );
  assert.deepEqual([...registeredHosts(saved)], [a.ip, c.ip]);
  assert.equal(saved[0].role, "ورود");
});
test("stop after current leaves other cameras untouched", async () => {
  let count = 0;
  globalThis.fetch = async (_, init) =>
    Response.json(JSON.parse(String(init?.body)));
  const result = await importBatch(
    [a, b, c].map((d) => ({ ...d, profile: { rtspPort: 8554 } })),
    "حضور",
    {},
    new AbortController().signal,
    () => {},
    () => count++,
    () => count > 0,
  );
  assert.deepEqual(result, { added: 1, failed: 0 });
  assert.equal(count, 1);
});

test("each device receives only its assigned login and rejection does not trigger a different login", async () => {
  const accounts = {
    [a.ip]: { username: "viewer1", password: "sample-one" },
    [b.ip]: { username: "viewer2", password: "sample-two" },
  };
  const sent: unknown[] = [];
  globalThis.fetch = async (_, init) => {
    const body = JSON.parse(String(init?.body));
    const ip = new URL(body.stream).hostname;
    if (body.password) sent.push([ip, body.username, body.password]);
    if (ip === a.ip || (ip === b.ip && !body.password))
      return new Response(null, { status: 422 });
    return Response.json({ stream: body.stream });
  };
  const devices = [a, b, c].map((d) => ({ ...d, profile: { rtspPort: 8554 } }));
  const results = await importBatch(
    devices,
    "حضور",
    accounts,
    new AbortController().signal,
    () => {},
    () => {},
  );
  assert.deepEqual(results, { added: 2, failed: 1 });
  assert.deepEqual(sent, [
    [a.ip, "viewer1", "sample-one"],
    [b.ip, "viewer2", "sample-two"],
  ]);
});

test("discovery uses a login only on its bound camera and never creates a record", async () => {
  const signal = new AbortController().signal;
  const account = { ip: a.ip, username: "viewer", password: "sample" };
  const calls: Record<string, string>[] = [];
  globalThis.fetch = async (path, init) => {
    assert.equal(path, "/api/rtsp/check");
    const body = JSON.parse(String(init?.body));
    calls.push(body);
    if (!body.password) return new Response(null, { status: 422 });
    return new Response(new Uint8Array([255, 216, 255, 217]), {
      headers: { "content-type": "image/jpeg" },
    });
  };
  assert.equal((await checkVideo(b, signal, account)).status.state, "login");
  assert.equal(
    (await checkVideo(a, signal, account)).status.state,
    "connected",
  );
  assert.equal(calls.length, 3);
  assert.deepEqual(
    calls.map((c) => c.username),
    [undefined, undefined, "viewer"],
  );
  assert.equal(calls[2].stream, "rtsp://192.168.1.11:554/");
});

test("incomplete or missing frames never show connected", async () => {
  const signal = new AbortController().signal;
  for (const response of [
    new Response(null, { status: 504 }),
    new Response(""),
    new Response(new Uint8Array([255, 216]), {
      headers: { "content-type": "image/jpeg" },
    }),
  ]) {
    globalThis.fetch = async () => response;
    assert.equal((await checkVideo(a, signal)).status.state, "failed");
  }
});

test("direct Dahua video uses media port and keeps a working stream after ONVIF refusal", async () => {
  const { dahuaDevice } = await import("../src/discovery.ts");
  const device = dahuaDevice({ ...a, profile: { auth: true, rtspPort: 8554 } });
  const seen: string[] = [];
  globalThis.fetch = async (path, init) => {
    const body = JSON.parse(String(init?.body));
    seen.push(String(path) + " " + body.stream);
    if (!body.password) return new Response(null, { status: 422 });
    return new Response(new Uint8Array([255, 216, 255, 217]), {
      headers: { "content-type": "image/jpeg" },
    });
  };
  const checked = await checkVideo(device, new AbortController().signal, {
    ip: a.ip,
    username: "viewer",
    password: "sample",
  });
  const expected =
    "rtsp://192.168.1.11:8554/cam/realmonitor?channel=1&subtype=0";
  assert.deepEqual(seen, Array(2).fill("/api/rtsp/check " + expected));
  assert.equal(checked.status.state, "connected");
  assert.equal(checked.device.profile?.streams?.[0], expected);
});
test("Dahua fallback uses the extra stream only on media failure", async () => {
  const { dahuaDevice } = await import("../src/discovery.ts");
  const device = dahuaDevice(a);
  globalThis.fetch = async (_, init) =>
    JSON.parse(String(init?.body)).stream.endsWith("subtype=0")
      ? new Response(null, { status: 404 })
      : new Response(new Uint8Array([255, 216, 255, 217]), {
          headers: { "content-type": "image/jpeg" },
        });
  const result = await checkVideo(device, new AbortController().signal);
  assert.equal(
    result.device.profile?.streams?.[0],
    "rtsp://192.168.1.11:554/cam/realmonitor?channel=1&subtype=1",
  );
});
