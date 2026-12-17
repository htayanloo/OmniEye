import { useEffect, useRef, useState, type ReactNode } from "react";
import { Alerts } from "./Alerts.tsx";
import { Brand, Icon } from "./Icon.tsx";
import { roles, type Identity } from "./Accounts.tsx";
import { logout } from "./api.ts";
const pages = [
  ["monitor", "نظارت", "monitor", "نظارت زنده"],
  ["dashboard", "داشبورد", "grid", "داشبورد نظارت"],
  ["archive", "آرشیو چهره‌ها", "scan", "آرشیو چهره‌ها"],
  ["events", "تردد و گزارش‌ها", "report", "تردد و گزارش‌ها"],
  ["cameras", "دوربین‌ها", "camera", "مدیریت دوربین‌ها"],
  ["directory", "افراد و گروه‌ها", "people", "افراد و گروه‌ها"],
  ["users", "کاربران و فعالیت‌ها", "admin", "کاربران و فعالیت‌ها"],
] as const;
const zone = { timeZone: "Asia/Tehran" };
const date = new Intl.DateTimeFormat("fa-IR", {
  ...zone,
  weekday: "long",
  year: "numeric",
  month: "long",
  day: "numeric",
});
const clock = new Intl.DateTimeFormat("fa-IR", {
  ...zone,
  timeStyle: "medium",
  hour12: false,
});
function TehranTime() {
  const [now, tick] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => tick(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <time className="tehran">
      <span>{date.format(now)}</span>
      <bdi>{clock.format(now)}</bdi> تهران
    </time>
  );
}
export function PanelShell({
  page,
  user,
  go,
  children,
}: {
  page: string;
  user: Identity;
  go: (page: string) => void;
  children: ReactNode;
}) {
  const [mini, fold] = useState(true);
  const drawer = useRef<HTMLDialogElement>(null);
  const [failed, fail] = useState(false);
  const title = pages.find((row) => row[0] === page)?.[3];
  useEffect(() => {
    document.title = title + " | OmniEye";
    window.scrollTo(0, 0);
  }, [title]);
  const rail = (
    <>
      <Brand />
      <nav aria-label="بخش‌های پنل">
        {pages
          .filter(([id]) => user.role === "admin" || id === "events")
          .map(([id, label, icon]) => (
            <button
              key={id}
              title={label}
              aria-label={label}
              aria-current={page === id ? "page" : undefined}
              onClick={() => {
                drawer.current?.close();
                go(id);
              }}
            >
              <Icon name={icon} />
              {label}
            </button>
          ))}
      </nav>
      <div className="operator">
        <div className="operator-info">
          <b aria-hidden="true">
            {user.name
              .split(/\s+/)
              .slice(0, 2)
              .map((x) => x[0])
              .join(" ")}
          </b>
          <div>
            {user.name}
            <span>{roles[user.role]}</span>
          </div>
        </div>
        <button
          aria-label="خروج از حساب"
          title="خروج از حساب"
          onClick={() => logout().catch(() => fail(true))}
        >
          <Icon name="exit" />
          خروج از حساب
        </button>
        {failed && <p role="alert">خروج انجام نشد. دوباره تلاش کنید.</p>}
      </div>
    </>
  );
  return (
    <div className="workspace" data-page={page} data-mini={mini}>
      <div className="panel-rail">{rail}</div>
      <dialog
        ref={drawer}
        className="mobile-nav"
        aria-label="فهرست بخش‌ها"
        onClick={(e) => {
          if (e.target === drawer.current) drawer.current.close();
        }}
      >
        <div className="panel-rail">
          <button
            className="drawer-close"
            aria-label="بستن فهرست"
            onClick={() => drawer.current?.close()}
          >
            <Icon name="close" />
          </button>
          {rail}
        </div>
      </dialog>
      <header className="topline">
        <button
          className="menu-toggle ghost"
          aria-label="فهرست بخش‌ها"
          onClick={() => drawer.current?.showModal()}
        >
          <Icon name="menu" />
        </button>
        <button
          className="ghost fold"
          onClick={() => fold(!mini)}
          aria-label={mini ? "باز کردن منو" : "جمع کردن منو"}
          aria-expanded={!mini}
        >
          <Icon name="fold" />
        </button>
        <h1>{title}</h1>
        <TehranTime />
        <Alerts user={user.id} />
      </header>
      {children}
    </div>
  );
}
