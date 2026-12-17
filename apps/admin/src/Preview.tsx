import { Icon } from "./Icon.tsx";
import React, { useEffect, useState } from "react";
import { validStream } from "./model.ts";
import { follow } from "./feed.ts";
type Props = { stream: string; autoPlay?: boolean } & (
  | {
      capture: () => Promise<void>;
      useFrame: (image: Blob) => Promise<void>;
      takePhoto?: never;
    }
  | { takePhoto: (image: Blob) => void; capture?: never; useFrame?: never }
);
export function Preview({
  stream,
  autoPlay = false,
  capture,
  useFrame,
  takePhoto,
}: Props) {
  const [running, run] = useState(autoPlay);
  const [visible, show] = useState(!document.hidden);
  const [status, setStatus] = useState("");
  const [size, measure] = useState("");
  const [frame, setFrame] = useState<{
    blob: Blob;
    url: string;
    time: string;
  } | null>(null);
  useEffect(() => {
    const changed = () => show(!document.hidden);
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, []);
  useEffect(() => {
    setFrame(null);
    if (!running || !visible) return;
    const controller = new AbortController();
    setStatus("در حال اتصال…");
    void follow(
      stream,
      controller.signal,
      (blob) => {
        setFrame({
          blob,
          url: URL.createObjectURL(blob),
          time: new Date().toLocaleTimeString("fa-IR"),
        });
        setStatus("متصل");
      },
      (message, seconds) => {
        setFrame(null);
        setStatus(
          message + (seconds ? " تلاش مجدد پس از " + seconds + " ثانیه" : ""),
        );
        if (!seconds) run(false);
      },
    );
    return () => controller.abort();
  }, [running, visible, stream]);
  useEffect(
    () => () => {
      if (frame) URL.revokeObjectURL(frame.url);
    },
    [frame],
  );
  return (
    <div className="preview">
      <div className="row">
        <button
          disabled={!validStream(stream)}
          onClick={() => {
            setStatus("");
            run(!running);
          }}
        >
          {!running && <Icon name="play" />}
          {running ? "توقف پخش" : "پیش‌نمایش زنده"}
        </button>
        {!running && capture && (
          <button className="ghost" onClick={capture}>
            تست تصویر RTSP
          </button>
        )}
        {frame && (
          <button
            className={takePhoto ? "" : "ghost"}
            onClick={() => {
              if (takePhoto) return takePhoto(frame.blob);
              void useFrame(frame.blob);
              run(false);
              setStatus("");
            }}
          >
            {capture ? (
              "انتخاب فریم برای زون"
            ) : (
              <>
                <Icon name="camera" /> عکس بگیر
              </>
            )}
          </button>
        )}
        {frame && (
          <a className="frame-download" href={frame.url} download="OmniEye.jpg">
            دانلود عکس با وضوح اصلی
          </a>
        )}
        <span role="status">{status}</span>
      </div>
      {frame && (
        <figure>
          <img
            alt="پیش‌نمایش زنده دوربین"
            src={frame.url}
            onLoad={({ currentTarget: img }) =>
              measure(img.naturalWidth + "×" + img.naturalHeight)
            }
          />
          <figcaption>
            آخرین دریافت · {frame.time} · <bdi dir="ltr">{size}</bdi>
          </figcaption>
        </figure>
      )}
    </div>
  );
}
