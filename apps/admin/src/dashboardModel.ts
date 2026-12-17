import type { FaceTest } from "./api.ts";
export type LiveCamera = [
  id: number,
  revision: number,
  name: string,
  role: string,
  stream: string,
];
export type DashboardData = { limit: number; cameras: LiveCamera[] };

export function cameraPage(data: DashboardData, requested: number, layout = 4) {
  const size = Math.max(1, Math.min(16, layout, data.limit));
  const total = Math.max(1, Math.ceil(data.cameras.length / size));
  const page = Math.min(total - 1, Math.max(0, requested));
  return {
    page,
    total,
    visible: data.cameras.slice(page * size, (page + 1) * size),
  };
}

export function faceSummary(result: FaceTest) {
  if (!result.faces.length) return "چهره‌ای دیده نشد";
  if (!result.gallery) return "عکسی برای تطبیق آماده نیست";
  return (
    result.faces
      .map((f) =>
        f.name && f.score !== null
          ? f.name + " (" + f.score.toFixed(2) + ")"
          : "ناشناس",
      )
      .join("، ") + (result.truncated ? " …" : "")
  );
}

export function cycleMatches(
  cameras: LiveCamera[],
  online: (id: number) => boolean,
  recognize: (camera: LiveCamera, signal: AbortSignal) => Promise<string>,
  show: (id: number, summary: string) => void,
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  let index = 0;
  async function next() {
    for (let n = 0; n < cameras.length; n++) {
      const camera = cameras[index];
      index = (index + 1) % cameras.length;
      const id = camera[0];
      if (!online(id)) continue;
      let text: string;
      try {
        text = await recognize(camera, controller.signal);
      } catch {
        text = "تشخیص در دسترس نیست";
      }
      if (!controller.signal.aborted && online(id)) show(id, text);
      break;
    }
    if (!controller.signal.aborted) timer = setTimeout(next, 500);
  }
  void next();
  return () => {
    controller.abort();
    clearTimeout(timer);
  };
}

export type Sighting = {
  key: string;
  camera: number;
  revision: number;
  source: string;
  at: number;
  photo: string;
  person: number | null;
  name: string | null;
  score: number | null;
  gallery: boolean;
};
export function sightings(
  camera: LiveCamera,
  result: FaceTest,
  at: number,
): Sighting[] {
  const [id, revision, source] = camera;
  return result.faces.flatMap((f, i) =>
    f.portrait
      ? [
          {
            key: [id, revision, at, i].join("-"),
            camera: id,
            revision,
            source,
            at,
            photo: f.portrait,
            person: f.id,
            name: f.name,
            score: f.score,
            gallery: result.gallery > 0,
          },
        ]
      : [],
  );
}
export function recentFaces(previous: Sighting[], batch: Sighting[]) {
  // Refresh a continuing match in place of flooding the list with the same person.
  return [
    ...batch,
    ...previous.filter(
      (old) =>
        !batch.some(
          (next) =>
            next.person !== null &&
            next.person === old.person &&
            next.camera === old.camera &&
            next.at - old.at < 10000,
        ),
    ),
  ].slice(0, 30);
}
