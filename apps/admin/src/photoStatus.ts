const labels: Record<string, string> = {
  pending: "در صف پردازش",
  ready: "آماده تشخیص",
  no_face: "بدون چهره",
  multiple_faces: "چند چهره",
  invalid_size: "ابعاد نامناسب",
  invalid_image: "تصویر نامعتبر",
  invalid_feature: "چهره نامعتبر",
  unsaved: "ذخیره نشده",
};

export function describePhoto(src: string, saved: string[], states: string[]) {
  const position = saved.indexOf(src);
  const state = position < 0 ? "unsaved" : (states[position] ?? "pending");
  return { state, label: labels[state] ?? "نیاز به بررسی" };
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
    parts.push(ready.toLocaleString("fa-IR") + " عکس برای تشخیص آماده است.");
  if (rejected) parts.push("عکس‌های ردشده را حذف یا جایگزین کنید.");
  if (statuses.includes("pending"))
    parts.push("عکس‌های ذخیره‌شده در حال بررسی هستند.");
  if (statuses.includes("unsaved") || photos.length !== saved.length)
    parts.push("برای ثبت تغییرات عکس‌ها، «ذخیره فرد» را بزنید.");
  return parts.join(" ");
}
