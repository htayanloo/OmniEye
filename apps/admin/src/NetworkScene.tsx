import { useState } from "react";
import type { equipment } from "./overview.ts";

type Nodes = ReturnType<typeof equipment>;
const rooms = [
  [0, 0, 4, 3],
  [4.2, 0, 3.8, 3],
  [0, 3.3, 2.6, 2.7],
  [2.8, 3.3, 5.2, 2.7],
];
const project = (x: number, y: number, z = 0) => [
  390 + (x - y) * 62,
  92 + (x + y) * 30 - z * 70,
];

function Building() {
  const shapes: React.ReactNode[] = [];
  function block(
    x: number,
    y: number,
    w: number,
    h: number,
    z: number,
    top = "#8fa3b1",
    left = "#526674",
    right = "#657987",
    base = 0,
  ) {
    const a = project(x, y + h, base),
      b = project(x + w, y + h, base),
      c = project(x + w, y, base);
    const A = project(x, y + h, z),
      B = project(x + w, y + h, z),
      C = project(x + w, y, z);
    shapes.push(
      <g key={shapes.length} stroke="#13202a55">
        <polygon points={[a, b, B, A].join(" ")} fill={left} />
        <polygon points={[b, c, C, B].join(" ")} fill={right} />
        <polygon
          points={[A, B, C, project(x, y, z)].join(" ")}
          fill={top}
          stroke="#b3c5cf55"
        />
      </g>,
    );
  }
  block(0, 0, 8, 0.12, 0.65, "#8a9ca7", "#495d69", "#647984");
  block(0, 0, 0.12, 6, 0.65);
  block(7.88, 0, 0.12, 6, 0.65);
  block(0, 5.88, 2.4, 0.12, 0.5);
  block(3, 5.88, 5, 0.12, 0.5);
  block(4.05, 0.15, 0.13, 2.55, 0.62, "#9babb0", "#596d78", "#748893");
  block(0.15, 3.05, 2.05, 0.13, 0.55);
  block(3.1, 3.05, 4.7, 0.13, 0.55);
  for (let i = 0; i < 3; i++) {
    block(
      4.65 + i * 0.95,
      0.45,
      0.6,
      1.9,
      0.45,
      "#a1aeb5",
      "#60717e",
      "#778b98",
    );
    block(
      3.2 + i * 1.35,
      4.05,
      0.85,
      0.7,
      0.21,
      "#8da0a8",
      "#536976",
      "#697e8b",
    );
    block(
      3.2 + i * 1.35,
      5.02,
      0.85,
      0.48,
      0.2,
      "#82959e",
      "#536976",
      "#697e8b",
    );
  }
  for (let i = 0; i < 2; i++) {
    block(
      0.45 + i * 1.1,
      4.1,
      0.65,
      0.65,
      0.3,
      "#99a9b0",
      "#536976",
      "#697e8b",
    );
    block(
      0.5 + i * 2.7,
      0.6,
      0.35,
      0.35,
      0.85,
      "#aab5bc",
      "#657886",
      "#81939f",
    );
  }
  block(1.45, 1.05, 1.15, 1.25, 0.27, "#385d5b", "#254643", "#346d65");
  block(1.65, 1.25, 0.75, 0.85, 0.49, "#65857b", "#365951", "#477e70");

  return <>{shapes}</>;
}

export function NetworkScene({
  nodes,
  select,
}: {
  nodes: Nodes;
  select: (i: number) => void;
}) {
  const [heat, toggle] = useState(false);
  const [zoom, resize] = useState(1);
  return (
    <section className="floor-panel">
      <h2>
        پایش دوربین‌ها <small>نمای شماتیک گروه‌ها</small>
        <button aria-pressed={heat} onClick={() => toggle(!heat)}>
          وضعیت فعالیت
        </button>
      </h2>
      <div className="map-window">
        <svg
          viewBox="-25 0 950 570"
          style={{ width: zoom * 100 + "%", height: zoom * 100 + "%" }}
          role="img"
          aria-label="گروه‌های دوربین"
        >
          <defs>
            <pattern
              id="grid-lines"
              width="124"
              height="60"
              patternUnits="userSpaceOnUse"
              y="32"
              x="18"
            >
              <path d="M0 0L124 60M124 0L0 60" fill="none" stroke="#46596355" />
            </pattern>
          </defs>
          <rect width="900" height="600" fill="url(#grid-lines)" />
          <path
            d="M-13 272L390 77L917 332L514 527V550L-13 295Z"
            fill="#26363f"
          />
          {rooms.map(([x, y, w, h], i) => {
            const node = nodes[i];
            const color = !node.count
              ? "#91a5b7"
              : node.enabled === node.count
                ? "#65e8d1"
                : "#efba74";
            return (
              <polygon
                key={i}
                onClick={() => select(i)}
                points={[
                  project(x, y),
                  project(x + w, y),
                  project(x + w, y + h),
                  project(x, y + h),
                ].join(" ")}
                stroke={color}
                strokeWidth="2"
                fill={heat ? color : "#41515b"}
                fillOpacity={heat ? 0.48 : 1}
              />
            );
          })}
          <g pointerEvents="none">
            <Building />
            <polyline
              points={[
                [0.8, 5.5],
                [0.8, 3.13],
                [2.65, 3.13],
                [2.65, 1.5],
                [4.3, 1.5],
                [4.3, 3.13],
                [6.5, 3.13],
                [6.5, 5.6],
              ]
                .map(([x, y]) => project(x, y))
                .join(" ")}
              fill="none"
              stroke="#65e8d1"
              strokeWidth="3"
              style={{ filter: "drop-shadow(0 0 5px #65e8d1)" }}
            />
          </g>
          {rooms.map(([x, y, w, h], i) => {
            const [cx, cy] = project(x + w / 2, y + h / 2);
            const node = nodes[i];
            return (
              <g
                key={i}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    select(i);
                  }
                }}
                transform={`translate(${cx} ${cy})`}
                onClick={() => select(i)}
              >
                <path d="M0 0V-38" stroke="#65e8d1" strokeWidth="2" />
                <circle r="5" fill="#65e8d1" />
                <rect
                  x="-91"
                  y="-109"
                  width="182"
                  height="72"
                  rx="8"
                  fill="#13202af5"
                  stroke="#64838e"
                />
                <text textAnchor="middle" fill="#e5edf5" fontSize="19" y="-81">
                  {node.label}
                </text>
                <text
                  textAnchor="middle"
                  fill={node.enabled < node.count ? "#efba74" : "#65e8d1"}
                  fontSize="18"
                  y="-52"
                >
                  {node.enabled.toLocaleString("fa")} فعال از{" "}
                  {node.count.toLocaleString("fa")}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <div className="map-tools">
        <span>
          {heat
            ? "سبز  فعال • نارنجی  دارای غیرفعال • خاکستری  خالی"
            : "برای مشاهدهٔ دوربین‌ها یک گروه را انتخاب کنید"}
        </span>
        <button
          aria-label="بزرگ‌نمایی"
          disabled={zoom >= 2}
          onClick={() => resize(zoom + 0.25)}
        >
          +
        </button>
        <button aria-label="بازنشانی نقشه" onClick={() => resize(1)}>
          {(zoom * 100).toLocaleString("fa")}٪
        </button>
        <button
          aria-label="کوچک‌نمایی"
          disabled={zoom <= 1}
          onClick={() => resize(zoom - 0.25)}
        >
          −
        </button>
      </div>
    </section>
  );
}
