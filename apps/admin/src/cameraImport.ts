import { ApiError, request } from "./api.ts";
import { streamPaths, type Device, type Profile } from "./discovery.ts";
import { validStream, type Camera } from "./model.ts";

export type Login = { username: string; password: string };
export type Outcome = {
  state: "connected" | "checking" | "added" | "login" | "failed";
  message: string;
};
export function registeredHosts(list: Camera[]) {
  const hosts = new Set<string>();
  for (const camera of list) {
    if (camera.kind === "rtsp" && validStream(camera.stream))
      hosts.add(new URL(camera.stream).hostname);
  }
  return hosts;
}

export async function readProfile(
  { ip, port }: Device,
  signal: AbortSignal,
  login?: Login,
): Promise<Profile> {
  return (
    await request("rtsp/discover", "POST", { ip, port, ...login }, signal)
  ).json();
}

export async function resolvePorts(
  devices: Device[],
  signal: AbortSignal,
  report: (device: Device) => void,
) {
  let next = 0;
  async function worker() {
    while (!signal.aborted && next < devices.length) {
      const device = devices[next++];
      let profile: Profile;
      try {
        profile = await readProfile(device, signal);
      } catch {
        profile = {};
      }
      if (!signal.aborted) report({ ...device, profile });
    }
  }
  await Promise.all([worker(), worker()]);
}

export async function importCamera(
  device: Device,
  role: string,
  login: Login | undefined,
  signal: AbortSignal,
): Promise<Camera> {
  const credentials =
    login?.username.trim() && login.password
      ? { username: login.username.trim(), password: login.password }
      : undefined;
  let profiles = device.profile ?? (await readProfile(device, signal));
  if (profiles.auth && credentials)
    profiles = await readProfile(device, signal, credentials);
  if (profiles.auth) throw new ApiError(422, "ONVIF login required.");
  const paths = streamPaths(device.ip, profiles);
  for (const stream of paths) {
    signal.throwIfAborted();
    const camera: Camera = {
      kind: "rtsp",
      enabled: true,
      name: "Camera " + device.ip,
      role,
      stream,
      zones: [],
      image: "",
    };
    // Creation checks a real JPEG before inserting a record. Only try another
    // profile if that verification explicitly failed before the insert.
    try {
      return await (await request("cameras", "POST", camera, signal)).json();
    } catch (e) {
      if (e instanceof ApiError && e.status === 422 && credentials) {
        return await (
          await request(
            "cameras",
            "POST",
            { ...camera, ...credentials },
            signal,
          )
        ).json();
      }
      if (!(e instanceof ApiError && [404, 502, 504].includes(e.status)))
        throw e;
    }
  }
  throw Error("No image received. Check the stream path manually.");
}

export async function importBatch(
  devices: Device[],
  role: string,
  logins: Record<string, Login>,
  signal: AbortSignal,
  report: (ip: string, status: Outcome) => void,
  save: (camera: Camera) => void,
  stop = () => false,
) {
  let added = 0,
    failed = 0;
  for (const device of devices) {
    if (signal.aborted || stop()) break;
    report(device.ip, {
      state: "checking",
      message: "Checking image…",
    });
    try {
      const camera = await importCamera(
        device,
        role,
        logins[device.ip],
        signal,
      );
      save(camera);
      added++;
      report(device.ip, { state: "added", message: "Added" });
    } catch (error) {
      if (signal.aborted) break;
      failed++;
      report(device.ip, {
        state:
          error instanceof ApiError && error.status === 422
            ? "login"
            : "failed",
        message: error instanceof Error ? error.message : "Could not save.",
      });
    }
  }
  return { added, failed };
}

export type BoundLogin = Login & { ip?: string };
export async function checkVideo(
  device: Device,
  signal: AbortSignal,
  account?: BoundLogin,
): Promise<{ device: Device; status: Outcome }> {
  const login =
    account?.ip === device.ip
      ? { username: account.username, password: account.password }
      : undefined;
  let profile = device.profile ?? {};
  let used = false;
  try {
    if (profile.auth && login) {
      profile = await readProfile(device, signal, login);
      used = true;
    }
    if (profile.auth)
      return {
        device,
        status: {
          state: "login",
          message: login ? "ONVIF login rejected" : "Account required for ONVIF",
        },
      };
    const paths = streamPaths(device.ip, profile);
    for (const stream of paths) {
      signal.throwIfAborted();
      let response: Response;
      try {
        response = await request("rtsp/check", "POST", { stream }, signal);
      } catch (e) {
        if (e instanceof ApiError && e.status === 422 && login) {
          used = true;
          response = await request(
            "rtsp/check",
            "POST",
            { stream, ...login },
            signal,
          );
        } else if (
          e instanceof ApiError &&
          [404, 502, 504].includes(e.status) &&
          stream !== paths.at(-1)
        )
          continue;
        else throw e;
      }
      const frame = await response.blob();
      const bytes = new Uint8Array(await frame.arrayBuffer());
      if (
        frame.type !== "image/jpeg" ||
        bytes.length < 4 ||
        bytes[0] !== 255 ||
        bytes[1] !== 216 ||
        bytes.at(-2) !== 255 ||
        bytes.at(-1) !== 217
      )
        continue;
      return {
        device: {
          ...device,
          profile: {
            ...profile,
            streams: [stream, ...paths.filter((p) => p !== stream)],
          },
        },
        status: {
          state: "connected",
          message: used
            ? "Image received · with account"
            : "Image received · without a password",
        },
      };
    }
  } catch (e) {
    signal.throwIfAborted();
    if (e instanceof ApiError && e.status === 422)
      return {
        device: { ...device, profile },
        status: {
          state: "login",
          message: login ? "RTSP login rejected" : "Password required for RTSP",
        },
      };
    if (e instanceof ApiError && [404, 424].includes(e.status))
      return {
        device,
        status: {
          state: "failed",
          message:
            e.status === 404
              ? "RTSP path not found"
              : "RTSP port connection refused",
        },
      };
    if (e instanceof ApiError && e.status === 429)
      return {
        device,
        status: { state: "failed", message: "Check capacity reached" },
      };
    if (e instanceof ApiError && e.status === 504)
      return {
        device,
        status: { state: "failed", message: "Connection timed out" },
      };
  }
  return {
    device: { ...device, profile },
    status: { state: "failed", message: "No image received" },
  };
}
