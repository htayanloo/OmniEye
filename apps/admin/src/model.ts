export type Point = { x: number; y: number };
export function framePoint(
  bounds: { left: number; top: number; width: number; height: number },
  clientX: number,
  clientY: number,
): Point {
  const clamp = (n: number) => Math.min(1, Math.max(0, n));
  return {
    x: clamp((clientX - bounds.left) / bounds.width),
    y: clamp((clientY - bounds.top) / bounds.height),
  };
}
export function rectangle(a: Point, b: Point) {
  const width = Math.abs(a.x - b.x),
    height = Math.abs(a.y - b.y);
  if (width < 0.005 || height < 0.005) return null;
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width, height };
}
export function validStream(value: string) {
  try {
    const url = new URL(value);
    return (
      /^rtsps?:\/\//i.test(value) &&
      !!url.hostname &&
      (!value.includes("?") ||
        /^\?(channel|subtype)=\d+(&(channel|subtype)=\d+)*$/.test(
          url.search,
        )) &&
      !/[#@\\\s]/.test(value) &&
      value.length <= 1024 &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}
export type Zone = NonNullable<ReturnType<typeof rectangle>> & { name: string };
export type Camera = {
  engines?: import("./engines.ts").Engines;
  kind: "rtsp" | "webcam";
  enabled: boolean;
  id?: number;
  revision?: number;
  name: string;
  stream: string;
  username?: string;
  role: string;
  zones: Zone[];
  desks?: import("./deskModel.ts").Desk[];
  image: string;
};

export function canPreview(draft: Camera, saved?: Camera) {
  return (
    draft.kind === "rtsp" &&
    saved?.kind === "rtsp" &&
    saved.enabled &&
    draft.enabled &&
    draft.stream === saved.stream
  );
}
