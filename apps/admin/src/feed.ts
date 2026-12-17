import { preview, ApiError } from "./api.ts";
export function delay(attempt: number) {
  return Math.min(30, 2 ** attempt);
}
export async function follow(
  stream: string,
  signal: AbortSignal,
  frame: (b: Blob) => void,
  failed: (message: string, seconds: number) => void,
) {
  let failures = 0;
  while (!signal.aborted) {
    try {
      const image = await preview(stream, signal);
      if (signal.aborted) return;
      frame(image);
      failures = 0;
    } catch (e) {
      if (signal.aborted) return;
      const status = e instanceof ApiError ? e.status : 0;
      const seconds = [400, 403, 422].includes(status) ? 0 : delay(failures++);
      const message =
        e instanceof ApiError && [403, 429].includes(status)
          ? e.message
          : "No image received.";
      failed(message, seconds);
      if (!seconds) return;
      await new Promise<void>((resolve) => {
        function done() {
          clearTimeout(timer);
          signal.removeEventListener("abort", done);
          resolve();
        }
        const timer = setTimeout(done, seconds * 1000);
        signal.addEventListener("abort", done, { once: true });
      });
    }
  }
}
