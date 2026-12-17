import type { Camera } from "./model.ts";

export const photoLimit = 6;
export type PhotoSource = Blob | HTMLVideoElement;

export function photoCameras(cameras: Camera[]) {
  return cameras.filter((c) => c.kind === "rtsp" && c.enabled && c.stream);
}

function compress(source: CanvasImageSource, width: number, height: number) {
  if (!width || !height) throw Error("No camera image received yet.");
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 768 / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("Could not capture image.");
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.88, 0.74, 0.55]) {
    const url = canvas.toDataURL("image/jpeg", quality);
    if (url.length <= 466666) return url;
  }
  throw Error("Image too large.");
}

export function webcamPhoto(source: HTMLVideoElement) {
  return compress(source, source.videoWidth, source.videoHeight);
}

async function photo(source: PhotoSource) {
  if ("videoWidth" in source) return webcamPhoto(source);
  if (
    !["image/jpeg", "image/png", "image/webp"].includes(source.type) ||
    source.size > 10_000_000
  )
    throw Error("Use a JPEG, PNG or WebP image up to 10 MB.");
  const bitmap = await createImageBitmap(source);
  try {
    return compress(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

export async function appendPhotos(current: string[], sources: PhotoSource[]) {
  const photos = [...current];
  if (sources.length + photos.length > photoLimit)
    throw Error("Select up to six images.");
  for (const source of sources) {
    const url = await photo(source);
    if (photos.includes(url)) throw Error("Duplicate image.");
    photos.push(url);
  }
  return photos;
}
