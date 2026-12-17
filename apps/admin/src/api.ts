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
        ? "کلید نامعتبر یا حساب غیرفعال است."
        : "دوباره وارد شوید.",
    );
  }
  if (response.status === 409 && path.startsWith("users"))
    throw Error("نام تکراری است یا حساب تغییر کرده است. فهرست را تازه کنید.");
  if (response.status === 409 && path.startsWith("adjustments"))
    throw Error(
      "رکورد تکراری یا تغییر هم‌زمان است. سوابق را تازه کنید. هیچ روزی از این درخواست ثبت نشد.",
    );
  if (response.status === 409 && path.startsWith("shifts"))
    throw Error(
      "برنامه با شیفت قبلی تداخل دارد یا اطلاعات تغییر کرده است. برنامه‌ها را بررسی کنید.",
    );
  if (response.status === 409)
    if (/^(groups|people)/.test(path))
      throw Error(
        "نام گروه تکراری است، گروه عضو دارد یا اطلاعات تغییر کرده است. فهرست را تازه کنید.",
      );
    else
      throw Error(
        "نشانی تکراری است یا داده تغییر کرده. صفحه را دوباره بارگذاری کنید.",
      );
  if (response.status === 403)
    throw new ApiError(
      403,
      "دسترسی مجاز نیست. وضعیت دوربین و نشانی ذخیره‌شده را بررسی کنید.",
    );
  if (response.status === 429)
    throw new ApiError(
      429,
      path === "webcam/test"
        ? "یک آزمایش در حال اجراست. کمی بعد دوباره تلاش کنید."
        : "ظرفیت پیش‌نمایش تکمیل است.",
    );
  if (
    path === "rtsp/check" ||
    path === "cameras" ||
    path.startsWith("cameras/")
  ) {
    if (response.status === 424)
      throw new ApiError(
        424,
        "دوربین اتصال به پورت RTSP را نپذیرفت. پورت پخش و فعال بودن RTSP را بررسی کنید.",
      );
    if (
      response.status === 404 &&
      (path === "rtsp/check" || method === "POST" || method === "PUT")
    )
      throw new ApiError(
        404,
        "مسیر پخش پیدا نشد. کانال و مسیر RTSP دوربین را بررسی کنید.",
      );
    if (response.status === 422)
      throw new ApiError(422, "نام کاربری و رمز دوربین را بررسی کنید.");
    if (response.status === 504)
      throw new ApiError(
        504,
        "مهلت دریافت تصویر تمام شد. اتصال و پورت را بررسی کنید.",
      );
    if (response.status === 502)
      throw new ApiError(
        502,
        "تصویر دریافت نشد. نشانی مسیر پخش و اتصال دوربین را بررسی کنید.",
      );
    if (response.status === 400)
      throw new ApiError(400, "نشانی یا اطلاعات دوربین معتبر نیست.");
  }
  if (!response.ok)
    throw new ApiError(
      response.status,
      "درخواست ناموفق بود (" + response.status + ")",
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
  }>;
};

export async function testWebcam(
  image: string,
  signal: AbortSignal,
): Promise<FaceTest> {
  const response = await request("webcam/test", "POST", { image }, signal);
  return response.json();
}
