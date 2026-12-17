import { useState } from "react";
import { Icon } from "./Icon.tsx";
import type { Sighting } from "./dashboardModel.ts";
const clock = new Intl.DateTimeFormat("fa-IR", {
  timeStyle: "medium",
  timeZone: "Asia/Tehran",
});
export function FaceRail({
  rows,
  clear,
  active,
}: {
  rows: Sighting[];
  clear: () => void;
  active: boolean;
}) {
  const [filter, pick] = useState(0);
  const visible = rows.filter(
    (x) =>
      filter === 0 || (filter === 1 ? x.person !== null : x.person === null),
  );
  return (
    <aside className="face-rail" aria-label="آخرین چهره‌ها">
      <h3>
        <Icon name="people" />
        آخرین چهره‌ها<em>{rows.length.toLocaleString("fa-IR")}</em>
      </h3>
      <div className="source-picker">
        {["همه", "شناسایی‌شده", "بدون تطبیق"].map((label, i) => (
          <button key={i} aria-pressed={i === filter} onClick={() => pick(i)}>
            {label}
          </button>
        ))}
      </div>
      <div className="face-history">
        {!visible.length && (
          <div className="empty-list">
            <Icon name="people" />
            {rows.length
              ? "موردی در این فیلتر نیست"
              : active
                ? "در انتظار ثبت چهره…"
                : "برای دیدن چهره‌ها، پخش و تشخیص را فعال کنید."}
          </div>
        )}
        {visible.map((x) => (
          <article key={x.key}>
            <img
              src={x.photo}
              alt={"چهره در " + x.source}
              width={72}
              height={72}
            />
            <div>
              <strong>
                {x.name ?? (x.gallery ? "ناشناس" : "تطبیق ممکن نیست")}
              </strong>
              <div className="match-state" data-known={x.person !== null}>
                {x.person !== null && x.score !== null
                  ? "شناسایی‌شده · شباهت " + x.score.toFixed(2)
                  : x.gallery
                    ? "شناسایی نشد"
                    : "عکس مرجع آماده نیست"}
              </div>
              <div className="face-source">
                <span>{x.source}</span>
                <time dateTime={new Date(x.at).toISOString()}>
                  {clock.format(x.at)}
                </time>
              </div>
            </div>
          </article>
        ))}
      </div>
      {rows.length > 0 && (
        <button className="ghost" onClick={clear}>
          پاک کردن فهرست
        </button>
      )}
    </aside>
  );
}
