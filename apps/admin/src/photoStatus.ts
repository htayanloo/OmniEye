const labels: Record<string, string> = {
  pending: "Queued",
  ready: "Ready for recognition",
  no_face: "No face",
  multiple_faces: "Multiple faces",
  invalid_size: "Invalid dimensions",
  invalid_image: "Invalid image",
  invalid_feature: "Invalid face",
  unsaved: "Unsaved",
};

export function describePhoto(src: string, saved: string[], states: string[]) {
  const position = saved.indexOf(src);
  const state = position < 0 ? "unsaved" : (states[position] ?? "pending");
  return { state, label: labels[state] ?? "Needs review" };
}

export function photoSummary(
  photos: string[],
  saved: string[],
  states: string[],
) {
  const statuses = photos.map((src) => describePhoto(src, saved, states).state);
  const ready = statuses.filter((s) => s === "ready").length;
  const rejected = statuses.filter(
    (s) => !["pending", "ready", "unsaved"].includes(s),
  ).length;
  const parts = [];
  if (ready)
    parts.push(ready.toLocaleString("en-US") + (ready === 1 ? " photo ready for recognition." : " photos ready for recognition."));
  if (rejected) parts.push("Remove or replace rejected photos.");
  if (statuses.includes("pending"))
    parts.push("Saved photos are being checked.");
  if (statuses.includes("unsaved") || photos.length !== saved.length)
    parts.push("Select “Save person” to save your photo changes.");
  return parts.join(" ");
}
