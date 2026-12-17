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
      overlay: React.ReactNode;
      onPlayer?: never;
      pose?: never;
    }
  | {
      overlay?: never;
      onPlayer: (v: HTMLVideoElement | null) => void;
      pose?: Pose;
    };

export function Webcam({ overlay, onPlayer, pose }: WebcamProps) {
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
          notify("Webcam disconnected.");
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
    if (!context) return notify("Could not capture frame.");
    context.drawImage(player, 0, 0, canvas.width, canvas.height);
    const image = canvas.toDataURL("image/jpeg", 0.8);
    if (!image.startsWith("data:image/jpeg;base64,"))
      return notify("Could not capture frame.");
    return image;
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
      notify(error instanceof Error ? error.message : "Recognition stopped.");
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
        notify(error instanceof Error ? error.message : "Test failed.");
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
        To access the webcam, open this panel over HTTPS in your browser. On the server
        itself, use localhost instead.
      </p>
    );
  if (!navigator.mediaDevices?.getUserMedia)
    return <p role="alert">This browser cannot access the webcam.</p>;
  return (
    <div className="preview webcam">
      {connected && !onPlayer && (
        <p>
          “Test recognition” sends one frame and “Continuous recognition” sends up to two frames per second to
          the server. These images are not stored and no attendance event is recorded.
        </p>
      )}
      <div className="row">
        {testing ? (
          <button onClick={stop}>Cancel test</button>
        ) : state === "idle" ? (
          <button onClick={() => start(selected)}>
            <Icon name="play" />
            Start webcam
          </button>
        ) : (
          <button onClick={stop}>
            {state === "starting" ? "Cancel" : "Stop webcam"}
          </button>
        )}
        {!testing && devices.length > 1 && (
          <select
            aria-label="Select webcam"
            value={selected}
            disabled={state === "starting"}
            onChange={(e) => {
              select(e.target.value);
              if (state === "live") void start(e.target.value);
            }}
          >
            <option value="">Default camera</option>
            {devices.map((d, i) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || "Camera " + (i + 1)}
              </option>
            ))}
          </select>
        )}
        {connected && !onPlayer && !continuous && state === "live" && (
          <button onClick={inspect}>
            <Icon name="zone" />
            Test recognition
          </button>
        )}
        {connected &&
          !onPlayer &&
          state === "live" &&
          (continuous ? (
            <button className="stop-analysis" onClick={stopAnalysis}>
              Stop recognition
            </button>
          ) : (
            <button onClick={startAnalysis}>
              <Icon name="play" />
              Continuous recognition
            </button>
          ))}
        <span role="status">
          {continuous
            ? result
              ? "Continuous recognition active"
              : "Checking first frame…"
            : testing
              ? "Checking frame…"
              : state === "starting"
                ? "Waiting for webcam access…"
                : message}
        </span>
      </div>
      <div className={continuous && result ? "live-pair" : undefined}>
        <div
          hidden={state === "idle"}
          className={onPlayer ? "portrait-live" : undefined}
        >
          {continuous && <h3>Live image</h3>}
          <div className={overlay ? "frame" : undefined}>
          <video
            ref={video}
            hidden={state === "idle"}
            muted
            playsInline
            aria-label="Webcam preview"
          />
          {state === "live" && overlay}
          </div>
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
                ? "Detecting angle…"
                : pose.direction === "unavailable"
                  ? "Pose guidance unavailable"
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
