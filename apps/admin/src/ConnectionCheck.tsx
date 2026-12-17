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
          ? "Signed in and received an image."
          : "Image received without a password.",
      );
      onVerified(connection);
    } catch (error) {
      if (ctrl.signal.aborted) return;
      if (error instanceof ApiError && error.status === 422) {
        requireAuth(true);
        report(
          login
            ? "Camera rejected the username or password."
            : "Camera requires a username and password.",
        );
      } else
        report(
          error instanceof Error && error.message
            ? error.message
            : "No image received. Check the camera address and connection.",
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
        Enter a local IP such as 192.168.1.20 or an RTSP address without a username or
        password.
      </p>
    );
  return (
    <div className="connection-check">
      <div role="status">
        {checking
          ? "Fetching camera image…"
          : message ||
            (!auth
              ? "Waiting to check address…"
              : "Enter a username and password.")}
      </div>
      {auth && (
        <div className="row">
          <label>
            Camera username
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
            Camera password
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
            Test login and image
          </button>
        </div>
      )}
      {frame && (
        <>
          <img
            src={frame}
            alt="Camera preview"
            onLoad={({ currentTarget: img }) =>
              measure(img.naturalWidth + "×" + img.naturalHeight)
            }
          />
          <a className="frame-download" href={frame} download="OmniEye.jpg">
            Download photo · <bdi dir="ltr">{size}</bdi>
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
            Retry without credentials
          </button>
          {!auth && !frame && (
            <button
              className="ghost"
              onClick={() => {
                invalidate();
                requireAuth(true);
              }}
            >
              Sign in with a username and password
            </button>
          )}
        </div>
      )}
    </div>
  );
}
