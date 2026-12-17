import { useEffect, useRef, useState } from "react";
import { ApiError, request } from "./api.ts";
import { validStream } from "./model.ts";

export type Connection = {
  stream: string;
  username: string;
  password?: string;
};
type Props = {
  stream: string;
  savedUser?: string;
  onVerified: (connection: Connection | undefined) => void;
};

export function ConnectionCheck({ stream, savedUser, onVerified }: Props) {
  const [username, user] = useState(savedUser ?? "");
  const [password, secret] = useState("");
  const [auth, requireAuth] = useState(false);
  const [message, report] = useState("");
  const [size, measure] = useState("");
  const [frame, show] = useState("");
  const [checking, wait] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      if (frame) URL.revokeObjectURL(frame);
    },
    [frame],
  );

  function invalidate() {
    controller.current?.abort();
    wait(false);
    show("");
    measure("");
    report("");
    onVerified(undefined);
  }

  async function test(login: boolean) {
    invalidate();
    const ctrl = new AbortController();
    controller.current = ctrl;
    const connection: Connection = login
      ? { stream, username: username.trim(), password }
      : { stream, username: "" };
    wait(true);
    try {
      const reply = await request(
        "rtsp/check",
        "POST",
        connection,
        ctrl.signal,
      );
      const image = await reply.blob();
      if (ctrl.signal.aborted) return;
      if (!image.size || image.type !== "image/jpeg") throw Error();
      show(URL.createObjectURL(image));
      requireAuth(login);
      report(
        login
          ? "ورود موفق بود و تصویر دریافت شد."
          : "تصویر بدون نیاز به رمز دریافت شد.",
      );
      onVerified(connection);
    } catch (error) {
      if (ctrl.signal.aborted) return;
      if (error instanceof ApiError && error.status === 422) {
        requireAuth(true);
        report(
          login
            ? "نام کاربری یا رمز دوربین پذیرفته نشد."
            : "دوربین به نام کاربری و رمز عبور نیاز دارد.",
        );
      } else
        report(
          error instanceof Error && error.message
            ? error.message
            : "تصویر دریافت نشد. نشانی و اتصال دوربین را بررسی کنید.",
        );
    } finally {
      if (!ctrl.signal.aborted) wait(false);
    }
  }

  // The editor remounts this component whenever the address changes.
  useEffect(() => {
    if (!validStream(stream)) return;
    const timer = window.setTimeout(() => void test(false), 650);
    return () => {
      clearTimeout(timer);
      controller.current?.abort();
    };
  }, [stream]);

  if (!stream) return null;
  if (!validStream(stream))
    return (
      <p role="status">
        یک IP محلی مانند 192.168.1.20 یا نشانی RTSP بدون نام کاربری و رمز وارد
        کنید.
      </p>
    );
  return (
    <div className="connection-check">
      <div role="status">
        {checking
          ? "در حال دریافت تصویر از دوربین…"
          : message ||
            (!auth
              ? "در انتظار بررسی نشانی…"
              : "نام کاربری و رمز را وارد کنید.")}
      </div>
      {auth && (
        <div className="row">
          <label>
            نام کاربری دوربین
            <input
              dir="ltr"
              autoComplete="off"
              maxLength={128}
              value={username}
              onChange={(e) => {
                invalidate();
                user(e.target.value);
              }}
            />
          </label>
          <label>
            رمز عبور دوربین
            <input
              dir="ltr"
              type="password"
              autoComplete="new-password"
              maxLength={256}
              value={password}
              onChange={(e) => {
                invalidate();
                secret(e.target.value);
              }}
            />
          </label>
          <button
            disabled={checking || !username.trim() || !password}
            onClick={() => void test(true)}
          >
            بررسی ورود و تصویر
          </button>
        </div>
      )}
      {frame && (
        <>
          <img
            src={frame}
            alt="تصویر آزمایشی دوربین"
            onLoad={({ currentTarget: img }) =>
              measure(img.naturalWidth + "×" + img.naturalHeight)
            }
          />
          <a className="frame-download" href={frame} download="OmniEye.jpg">
            دانلود عکس · <bdi dir="ltr">{size}</bdi>
          </a>
        </>
      )}
      {!checking && message && (
        <div className="row">
          <button
            className="ghost"
            onClick={() => {
              requireAuth(false);
              secret("");
              void test(false);
            }}
          >
            بررسی دوباره بدون رمز
          </button>
          {!auth && !frame && (
            <button
              className="ghost"
              onClick={() => {
                invalidate();
                requireAuth(true);
              }}
            >
              ورود با نام کاربری و رمز
            </button>
          )}
        </div>
      )}
    </div>
  );
}
