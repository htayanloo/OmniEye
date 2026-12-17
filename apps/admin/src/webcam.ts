export async function acquireCamera(
  devices: MediaDevices,
  id: string,
  signal: AbortSignal,
) {
  const stream = await devices.getUserMedia({
    video: id ? { deviceId: { exact: id } } : true,
    audio: false,
  });
  const release = () => stream.getTracks().forEach((track) => track.stop());
  if (signal.aborted) {
    release();
    return null;
  }
  signal.addEventListener("abort", release, { once: true });
  return stream;
}

export function webcamError(error: unknown) {
  switch ((error as Error)?.name) {
    case "NotAllowedError":
      return "اجازه دسترسی به دوربین را در تنظیمات مرورگر فعال کنید.";
    case "NotFoundError":
    case "OverconstrainedError":
      return "دوربین پیدا نشد. اتصال دستگاه را بررسی کنید.";
    case "NotReadableError":
      return "وب‌کم در دسترس نیست. برنامه‌های دیگرِ استفاده‌کننده از دوربین را ببندید.";
    default:
      return "تصویر وب‌کم دریافت نشد. دوباره تلاش کنید.";
  }
}

import type { FaceTest } from "./api.ts";

export type ProcessedFrame = {
  image: string;
  result: FaceTest;
  time?: string;
};

export async function recognizeContinuously(
  signal: AbortSignal,
  grab: () => string | void,
  inspect: (image: string, signal: AbortSignal) => Promise<FaceTest>,
  display: (frame: ProcessedFrame) => void,
) {
  while (!signal.aborted) {
    const started = performance.now();
    const image = grab();
    if (!image) throw Error("تصویر تازه از وب‌کم دریافت نشد.");
    const time = new Date().toLocaleTimeString("fa-IR");
    const result = await inspect(image, signal);
    if (signal.aborted) return;
    display({ image, result, time });
    if (signal.aborted) return;
    // Limit the start rate to two frames/sec, even on a fast server.
    const wait = Math.max(0, 500 - (performance.now() - started));
    await new Promise<void>((resolve) => {
      function done() {
        clearTimeout(timer);
        signal.removeEventListener("abort", done);
        resolve();
      }
      const timer = setTimeout(done, wait);
      signal.addEventListener("abort", done, { once: true });
    });
  }
}
