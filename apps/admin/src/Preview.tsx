import { Icon } from "./Icon.tsx";
import React, { useEffect, useState } from "react";
import { validStream } from "./model.ts";
import { follow } from "./feed.ts";
type Props = { onSample?: (blob: Blob)=>void; stream: string; autoPlay?: boolean } & (
  | { editor: { running: boolean; run: (value: boolean) => void; deskMode: boolean; overlay: React.ReactNode }; takePhoto?: never }
  | { takePhoto: (image: Blob) => void; editor?: never }
);
export function Preview({ onSample, stream, autoPlay = false, editor, takePhoto }: Props) {
  const [localRunning, setLocalRunning] = useState(autoPlay);
  const running = editor?.running ?? localRunning;
  const run = editor?.run ?? setLocalRunning;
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
    setStatus("Connecting…");
    void follow(
      stream,
      controller.signal,
      (blob) => {
        onSample?.(blob);
        setFrame({
          blob,
          url: URL.createObjectURL(blob),
          time: new Date().toLocaleTimeString("en-GB"),
        });
        setStatus("Connected");
      },
      (message, seconds) => {
        setFrame(null);
        setStatus(
          message + (seconds ? " Retrying in " + seconds + " seconds" : ""),
        );
        if (!seconds) run(false);
      },
    );
    return () => controller.abort();
  }, [running, visible, stream, run, onSample]);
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
          {running ? "Stop playback" : "Live preview"}
        </button>
        {frame && takePhoto && (
          <button onClick={() => takePhoto(frame.blob)}>
            <Icon name="camera" /> Take photo
          </button>
        )}
        {frame && (
          <a className="frame-download" href={frame.url} download="OmniEye.jpg">
            Download full-resolution image
          </a>
        )}
        <span role="status">{status}</span>
      </div>
      {frame && (
        <figure>
          <div className={editor ? "frame" : undefined} data-desks={editor?.deskMode}>
          <img
            alt="Live camera preview"
            src={frame.url}
            onLoad={({ currentTarget: img }) =>
              measure(img.naturalWidth + "×" + img.naturalHeight)
            }
          />
          {editor?.overlay}
          </div>
          <figcaption>
            Last received · {frame.time} · <bdi dir="ltr">{size}</bdi>
          </figcaption>
        </figure>
      )}
    </div>
  );
}
