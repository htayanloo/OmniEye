import { connected, testWebcam } from "./api.ts";
import { FaceResult } from "./FaceResult.tsx";
import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon.tsx";
import {
  acquireCamera,
  webcamError,
  recognizeContinuously,
  type ProcessedFrame,
} from "./webcam.ts";

import { labels } from "./pose.ts";
import type { Pose } from "./pose.ts";
type WebcamProps =
  | {
      useFrame: (image: string) => void;
      onPlayer?: never;
      pose?: never;
    }
  | {
      useFrame?: never;
      onPlayer: (v: HTMLVideoElement | null) => void;
      pose?: Pose;
    };

export function Webcam({ useFrame, onPlayer, pose }: WebcamProps) {
  const video = useRef<HTMLVideoElement>(null);
  const control = useRef<AbortController | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selected, select] = useState("");
  const [state, setState] = useState<"idle" | "starting" | "live">("idle");
  const [message, notify] = useState("");

  const pending = useRef<AbortController | null>(null);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<ProcessedFrame | null>(null);
  const [continuous, setContinuous] = useState(false);

  function stopAnalysis() {
    pending.current?.abort();
    pending.current = null;
    setTesting(false);
    setContinuous(false);
    setResult(null);
  }

  function stop() {
    stopAnalysis();
    control.current?.abort();
    control.current = null;
    if (video.current) video.current.srcObject = null;
    setState("idle");
  }
  useEffect(() => {
    function hide() {
      if (document.hidden) stop();
    }
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", stop);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", stop);
      pending.current?.abort();
      control.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (
      onPlayer &&
      !document.hidden &&
      window.isSecureContext &&
      typeof navigator.mediaDevices?.getUserMedia === "function"
    )
      void start("");
  }, []);
  useEffect(() => {
    if (state === "live" && onPlayer) {
      onPlayer(video.current);
      return () => onPlayer(null);
    }
  }, [state, onPlayer]);

  async function start(id: string) {
    stop();
    notify("");
    setState("starting");
    const controller = new AbortController();
    control.current = controller;
    const { signal } = controller;
    try {
      const stream = await acquireCamera(navigator.mediaDevices, id, signal);
      if (!stream || signal.aborted) return;
      const player = video.current!;
      const track = stream.getVideoTracks()[0];
      track.addEventListener(
        "ended",
        () => {
          stop();
          notify("ارتباط با وب‌کم قطع شد.");
        },
        { signal },
      );
      player.srcObject = stream;
      await player.play();
      if (signal.aborted) return;
      setState("live");
      const list = await navigator.mediaDevices
        .enumerateDevices()
        .catch(() => []);
      if (signal.aborted) return;
      setDevices(list.filter((d) => d.kind === "videoinput" && d.deviceId));
      select(track.getSettings().deviceId || "");
    } catch (error) {
      if (signal.aborted) return;
      stop();
      select("");
      notify(webcamError(error));
    }
  }

  function grab() {
    const player = video.current;
    if (!player?.videoWidth || !player.videoHeight) return;
    const canvas = document.createElement("canvas");
    const scale = Math.min(
      1,
      1280 / player.videoWidth,
      960 / player.videoHeight,
    );
    canvas.width = Math.round(player.videoWidth * scale);
    canvas.height = Math.round(player.videoHeight * scale);
    const context = canvas.getContext("2d");
    if (!context) return notify("ثبت فریم ممکن نشد.");
    context.drawImage(player, 0, 0, canvas.width, canvas.height);
    const image = canvas.toDataURL("image/jpeg", 0.8);
    if (!image.startsWith("data:image/jpeg;base64,"))
      return notify("ثبت فریم ممکن نشد.");
    return image;
  }

  function capture() {
    if (!useFrame) return;
    const image = grab();
    if (!image) return;
    stop();
    useFrame(image);
  }

  async function startAnalysis() {
    if (pending.current || !control.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setContinuous(true);
    notify("");
    try {
      await recognizeContinuously(
        controller.signal,
        grab,
        testWebcam,
        setResult,
      );
    } catch (error) {
      if (pending.current !== controller) return;
      stopAnalysis();
      notify(error instanceof Error ? error.message : "تشخیص متوقف شد.");
    }
  }

  async function inspect() {
    const image = grab();
    if (!image) return;
    stop();
    notify("");
    const controller = new AbortController();
    pending.current = controller;
    setTesting(true);
    try {
      const data = await testWebcam(image, controller.signal);
      if (!controller.signal.aborted) setResult({ image, result: data });
    } catch (error) {
      if (!controller.signal.aborted)
        notify(error instanceof Error ? error.message : "آزمایش انجام نشد.");
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setTesting(false);
      }
    }
  }

  if (!window.isSecureContext)
    return (
      <p role="alert">
        برای دسترسی به وب‌کم، پنل را با HTTPS باز کنید. اگر روی دستگاه سرور
        هستید از localhost استفاده کنید.
      </p>
    );
  if (!navigator.mediaDevices?.getUserMedia)
    return <p role="alert">این مرورگر به وب‌کم دسترسی ندارد.</p>;
  return (
    <div className="preview webcam">
      {!onPlayer && (
        <p>
          پیش‌نمایش در مرورگر اجرا می‌شود. فریم انتخابی برای زون همراه تنظیمات
          دوربین ذخیره می‌شود.
        </p>
      )}
      {connected && !onPlayer && (
        <p>
          «آزمایش تشخیص» یک فریم و «تشخیص پیوسته» تا دو فریم در ثانیه به سرور
          می‌فرستد. این تصاویر ذخیره نمی‌شوند و رویداد تردد ثبت نمی‌شود.
        </p>
      )}
      <div className="row">
        {testing ? (
          <button onClick={stop}>لغو آزمایش</button>
        ) : state === "idle" ? (
          <button onClick={() => start(selected)}>
            <Icon name="play" />
            روشن کردن وب‌کم
          </button>
        ) : (
          <button onClick={stop}>
            {state === "starting" ? "لغو" : "توقف وب‌کم"}
          </button>
        )}
        {!testing && devices.length > 1 && (
          <select
            aria-label="انتخاب وب‌کم"
            value={selected}
            disabled={state === "starting"}
            onChange={(e) => {
              select(e.target.value);
              if (state === "live") void start(e.target.value);
            }}
          >
            <option value="">دوربین پیش‌فرض</option>
            {devices.map((d, i) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || "دوربین " + (i + 1)}
              </option>
            ))}
          </select>
        )}
        {useFrame && !continuous && state === "live" && (
          <button className="ghost" onClick={capture}>
            انتخاب فریم برای زون
          </button>
        )}
        {connected && !onPlayer && !continuous && state === "live" && (
          <button onClick={inspect}>
            <Icon name="zone" />
            آزمایش تشخیص
          </button>
        )}
        {connected &&
          !onPlayer &&
          state === "live" &&
          (continuous ? (
            <button className="stop-analysis" onClick={stopAnalysis}>
              توقف تشخیص
            </button>
          ) : (
            <button onClick={startAnalysis}>
              <Icon name="play" />
              تشخیص پیوسته
            </button>
          ))}
        <span role="status">
          {continuous
            ? result
              ? "تشخیص پیوسته فعال است"
              : "در حال بررسی اولین فریم…"
            : testing
              ? "در حال بررسی فریم…"
              : state === "starting"
                ? "در انتظار دسترسی به وب‌کم…"
                : message}
        </span>
      </div>
      <div className={continuous && result ? "live-pair" : undefined}>
        <div
          hidden={state === "idle"}
          className={onPlayer ? "portrait-live" : undefined}
        >
          {continuous && <h3>تصویر زنده</h3>}
          <video
            ref={video}
            hidden={state === "idle"}
            muted
            playsInline
            aria-label="پیش‌نمایش وب‌کم"
          />
          {pose?.width && pose.height && (
            <span
              className="portrait-frame"
              aria-hidden="true"
              style={{
                left: 100 * (1 - pose.x! - pose.width) + "%",
                top: 100 * pose.y! + "%",
                width: 100 * pose.width + "%",
                height: 100 * pose.height + "%",
              }}
            />
          )}
          {onPlayer && state === "live" && (
            <b className="pose-caption">
              {!pose
                ? "در حال تشخیص جهت…"
                : pose.direction === "unavailable"
                  ? "راهنمای جهت در دسترس نیست"
                  : labels[pose.direction]}
            </b>
          )}
        </div>
        {result && (
          <FaceResult
            {...result}
            clear={continuous ? undefined : () => setResult(null)}
          />
        )}
      </div>
    </div>
  );
}
