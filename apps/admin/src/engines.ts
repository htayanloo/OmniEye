export const engineNames = {
  faces: "Face recognition",
  people: "People detection",
  objects: "Object changes",
  desks: "Desk occupancy",
  attendance: "Attendance",
  archive: "Face archive",
};
export type Engine = keyof typeof engineNames;
export type Engines = Record<Engine, boolean>;
export const keys = Object.keys(engineNames) as Engine[];
export const defaults: Engines = {
  faces: true, people: true, objects: true, desks: true, attendance: true, archive: true,
};

export function needsFaces(key: Engine) {
  return key === "attendance" || key === "archive";
}

export function changeEngine(current: Engines, key: Engine, on: boolean): Engines {
  const next = { ...current, [key]: on };
  if (key === "faces" && !on) next.archive = next.attendance = false;
  if (needsFaces(key) && on) next.faces = true;
  return next;
}

export function liveEngines(settings = defaults, hasDesks = false, recognition = true, scene = true) {
  const faces = recognition && settings.faces;
  const desks = scene && settings.desks && hasDesks;
  const people = scene && settings.people;
  const objects = scene && settings.objects;
  return { faces, desks, people, objects, analyzeScene: people || objects || desks,
    archive: faces && settings.archive };
}
