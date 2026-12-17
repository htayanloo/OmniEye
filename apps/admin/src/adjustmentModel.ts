export const kinds = {
  leave: "مرخصی",
  mission: "مأموریت",
  holiday: "تعطیل رسمی",
  add: "تردد جاافتاده",
  replace: "اصلاح ساعت یا نوع",
  exclude: "حذف از محاسبه",
};
export type Kind = keyof typeof kinds;
export const calendarKind = (kind: Kind) =>
  kind === "leave" || kind === "mission" || kind === "holiday";
export const needsOriginal = (kind: Kind) =>
  kind === "replace" || kind === "exclude";
export const needsTime = (kind: Kind) => kind === "add" || kind === "replace";
export function changePayload(
  kind: Kind,
  start: string,
  end: string,
  person: string,
  event: string,
  time: string,
  role: string,
  reason: string,
) {
  const [hours, minutes, seconds = 0] = time.split(":").map(Number);
  const at = hours * 3600 + minutes * 60 + seconds;
  if (!start || (calendarKind(kind) && (!end || end < start)))
    throw Error("بازه تاریخ را بررسی کنید.");
  if (kind !== "holiday" && !person) throw Error("فرد را انتخاب کنید.");
  if (needsOriginal(kind) && !event) throw Error("رویداد اصلی را انتخاب کنید.");
  if (needsTime(kind) && (!Number.isInteger(at) || at < 0 || at >= 86400))
    throw Error("ساعت را بررسی کنید.");
  if (!reason.trim()) throw Error("دلیل یا عنوان را وارد کنید.");
  return {
    kind,
    start,
    end: calendarKind(kind) ? end : start,
    person: kind === "holiday" ? null : Number(person),
    event: needsOriginal(kind) ? Number(event) : null,
    seconds: needsTime(kind) ? at : null,
    role: needsTime(kind) ? role : null,
    reason: reason.trim(),
  };
}
