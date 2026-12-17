const paths = {
  network: "M8 3h8v6H8zM2 16h7v5H2zm13 0h7v5h-7zM12 9v4m-7 3v-3h14v3",
  building: "M3 21h18M5 21V5l10-3v19M15 9h5v12M9 8h2M9 12h2M9 16h2", 
  search: "M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0Zm-2 6 6 6",
  list: "M3 5h1m4 0h13M3 12h1m4 0h13M3 19h1m4 0h13",
  edit: "M4 16 16 4q2-2 4 0t0 4L8 20l-5 1zM14 6l4 4",
  fold: "M15 5l-7 7 7 7",

  monitor: "M4 3h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V5q0-2 2-2ZM12 17v4m-5 0h10",
  scan: "M3 8V5q0-2 2-2h3m8 0h3q2 0 2 2v3M3 16v3q0 2 2 2h3m8 0h3q2 0 2-2v-3M15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0M7 18q5-7 10 0",
  report: "M5 3h10l4 4v14H5zM14 3v5h5M9 12h6m-6 4h6",
  admin:
    "M14 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 21v-2a6 6 0 0 1 6-6h3m9 4a3 3 0 1 1-6 0 3 3 0 0 1 6 0M17 12v2m0 6v2m-5-5h2m6 0h2m-9-4 2 2m4 4 2 2m0-8-2 2m-4 4-2 2",
  menu: "M3 6h18M3 12h18M3 18h18",
  close: "M5 5l14 14M19 5 5 19",
  pause: "M8 5v14m8-14v14",
  expand: "M3 9V3h6M3 15v6h6M15 3h6v6m0 6v6h-6",

  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  camera: "M4 5h10q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2ZM16 10l6-4v12l-6-4",
  people:
    "M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12.5 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M16 3a4 4 0 0 1 0 8m1 3a5 5 0 0 1 5 5v2",
  events: "M3 12a9 9 0 1 0 2-6L3 8m0-5v5h5m4-1v5l3 2",
  exit: "M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5m6-14 5 5-5 5m5-5H9",
  plus: "M12 5v14M5 12h14",
  upload: "M12 16V3m-5 5 5-5 5 5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4",
  zone: "M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5m5-8h8v8H8z",
  check: "M4 12l5 5L20 6",
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3",
  play: "M7 4v16l13-8z",
  refresh:
    "M21 10a9 9 0 0 0-16-4L3 9m0-6v6h6m-6 5a9 9 0 0 0 16 4l2-3m0 6v-6h-6",
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      className="icon"
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function Brand() {
  return (
    <strong className="brand" dir="ltr">
      <svg
        viewBox="0 0 40 40"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      >
        <path d="M3 20Q20 -5 37 20Q20 45 3 20Z" />
        <circle cx="20" cy="20" r="6" fill="currentColor" />
        <path d="M4 10V5h6m20 30h6v-5" />
      </svg>
      OmniEye
    </strong>
  );
}
