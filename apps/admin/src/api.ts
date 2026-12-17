import type { Camera } from "./model.ts";

export const connected = !!document.querySelector('meta[name="omnieye-api"]');
export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export async function request(
  path: string,
  method = "GET",
  data?: unknown,
  signal?: AbortSignal,
) {
  const response = await fetch("/api/" + path, {
    method,
    headers: { "X-OmniEye": "1", "Content-Type": "application/json" },
    body: JSON.stringify(data),
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
      : AbortSignal.timeout(15000),
  });
  if (response.status === 401) {
    if (path !== "session")
      window.dispatchEvent(new Event("omnieye-signed-out"));
    throw Error(
      path === "session"
        ? "Invalid key or inactive account."
        : "Sign in again.",
    );
  }
  if(path==="building/layout" && response.status===422)
    throw Error("A camera would lose its position. Move it before removing this area.");
  if(path==="building/layout" && response.status===409)
    throw Error("Another administrator changed the maps. Cancel to reload the latest version.");
  if (response.status === 409 && path === "building")
    throw Error("The camera or position changed. Cancel and select it again.");
  if (response.status === 409 && path === "cameras/engines")
    throw Error("A camera changed. No settings were saved. Refresh the camera list and try again.");
  if (response.status === 409 && path.startsWith("users"))
    throw Error("Duplicate name or account changed. Refresh the list.");
  if (response.status === 409 && path.startsWith("adjustments"))
    throw Error(
      "Duplicate record or concurrent change. Refresh the history. No dates from this request were saved.",
    );
  if (response.status === 409 && path.startsWith("shifts"))
    throw Error(
      "Overlapping shifts or schedule changed. Review the schedules.",
    );
  if (response.status === 409)
    if (/^(groups|people)/.test(path))
      throw Error(
        "Group name already exists, group is not empty or data changed. Refresh the list.",
      );
    else
      throw Error(
        "Duplicate address or data changed. Reload the page.",
      );
  if (response.status === 403)
    throw new ApiError(
      403,
      "Access denied. Check the camera status and saved address.",
    );
  if (response.status === 429)
    throw new ApiError(
      429,
      path === "webcam/test"
        ? "A test is already running. Try again shortly."
        : "Preview capacity reached.",
    );
  if (
    path === "rtsp/check" ||
    path === "cameras" ||
    path.startsWith("cameras/")
  ) {
    if (response.status === 424)
      throw new ApiError(
        424,
        "Camera refused the connection to the RTSP port. Check the streaming port and make sure RTSP is enabled.",
      );
    if (
      response.status === 404 &&
      (path === "rtsp/check" || method === "POST" || method === "PUT")
    )
      throw new ApiError(
        404,
        "Stream path not found. Check the channel and RTSP path on the camera.",
      );
    if (response.status === 422)
      throw new ApiError(422, "Check the camera username and password.");
    if (response.status === 504)
      throw new ApiError(
        504,
        "Image request timed out. Check the connection and port.",
      );
    if (response.status === 502)
      throw new ApiError(
        502,
        "No image received. Check the stream address and camera connection.",
      );
    if (response.status === 400)
      throw new ApiError(400, "Invalid camera address or details.");
  }
  if (!response.ok)
    throw new ApiError(
      response.status,
      "Request failed (" + response.status + ")",
    );
  return response;
}
export async function cameras(): Promise<Camera[]> {
  return (await request("cameras")).json();
}
export async function persist(
  c: Camera,
  remove: boolean,
  password?: string,
): Promise<Camera | undefined> {
  const path = c.id ? "cameras/" + c.id + "/" + c.revision : "cameras";
  if (remove) {
    await request(path, "DELETE");
    return;
  }
  return (
    await request(path, c.id ? "PUT" : "POST", { ...c, password })
  ).json();
}
export async function snapshot(stream: string) {
  return (await request("snapshot", "POST", { stream })).blob();
}

export async function login(key: string) {
  await request("session", "POST", key);
}
export async function logout() {
  await request("session", "DELETE");
  window.dispatchEvent(new Event("omnieye-signed-out"));
}

export async function preview(stream: string, signal: AbortSignal) {
  return (await request("preview", "POST", { stream }, signal)).blob();
}

export type FaceTest = {
  objects?: Array<{
    label: string;
    score: number;
    x: number;
    y: number;
    width: number;
    height: number;
  }>;
  gallery: number;
  truncated: boolean;
  faces: Array<{
    x: number;
    y: number;
    width: number;
    height: number;
    id: number | null;
    name: string | null;
    score: number | null;
    portrait?: string;
    track?: string;
  }>;
};

export async function testWebcam(
  image: string,
  signal: AbortSignal,
): Promise<FaceTest> {
  const response = await request("webcam/test", "POST", { image }, signal);
  return response.json();
}
