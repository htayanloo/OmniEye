import { useState } from "react";
import { Icon } from "./Icon.tsx";
import type { Sighting } from "./dashboardModel.ts";
const clock = new Intl.DateTimeFormat("en-GB", {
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
    <aside className="face-rail" aria-label="Latest faces">
      <h3>
        <Icon name="people" />
        Latest faces<em>{rows.length.toLocaleString("en-US")}</em>
      </h3>
      <div className="source-picker">
        {["All", "Recognized", "Unmatched"].map((label, i) => (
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
              ? "No matching results"
              : active
                ? "Waiting for faces…"
                : "Enable playback and recognition to see faces."}
          </div>
        )}
        {visible.map((x) => (
          <article key={x.key}>
            <img
              src={x.photo}
              alt={"faces in " + x.source}
              width={72}
              height={72}
            />
            <div>
              <strong>
                {x.name ?? (x.gallery ? "Unknown" : "Matching unavailable")}
              </strong>
              <div className="match-state" data-known={x.person !== null}>
                {x.person !== null && x.score !== null
                  ? "Recognized · Similarity " + x.score.toFixed(2)
                  : x.gallery
                    ? "Unrecognized"
                    : "No reference photo ready"}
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
          Clear list
        </button>
      )}
    </aside>
  );
}
