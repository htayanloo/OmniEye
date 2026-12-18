import { useEffect, useRef, useState } from "react";
import { request, ApiError } from "./api.ts";

import {
  labels,
  relativePose,
  poseProgress,
  stableCapture,
  captureCandidate,
  type Pose,
  type Direction,
} from "./pose.ts";
import { webcamPhoto, photoLimit } from "./photos.ts";

export function usePose(
  active: boolean,
  photos: string[],
  busy: boolean,
  add: (image: string) => void,
) {
  const [player, setPlayer] = useState<HTMLVideoElement | null>(null);
  const [live, show] = useState<Pose>();
  const [results, setResults] = useState(new Map<string, Direction>());
  const reference = useRef<{ src: string; ratio: number } | null>(null);
  useEffect(() => {
    if (
      !active ||
      (reference.current && !photos.includes(reference.current.src))
    )
      reference.current = null;
    setResults((old) => {
      if (
        !old.size ||
        (active && [...old.keys()].every((src) => photos.includes(src)))
      )
        return old;
      return new Map(
        [...old].filter(([src]) => active && photos.includes(src)),
      );
    });
  }, [active, photos]);
  useEffect(() => {
    show(undefined);
    if (!active || busy || document.hidden) return;
    const { remaining } = poseProgress(photos, results);
    const stable = stableCapture();
    let previous: {image:string;pose:Pose}|undefined;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    let retries = 0;
    async function check() {
      const photo = photos.find((src) => !results.has(src));
      if (!photo && (!player || player.paused || !player.videoWidth)) return;
      if (!photo && (!remaining.length || photos.length >= photoLimit)) return;
      let image = photo;
      let pose: Pose;
      try {
        image ??= webcamPhoto(player!);
        const response = await request(
          "webcam/pose",
          "POST",
          { image },
          signal,
        );
        pose = await response.json();
        if (!Object.hasOwn(labels, pose.direction)) throw Error();
      } catch (error) {
        stable(undefined);
        if (signal.aborted) return;
        if (
          error instanceof ApiError &&
          error.status === 429 &&
          retries++ < 3
        ) {
          timer = window.setTimeout(check, 550);
          return;
        }
        pose = { direction: "unavailable" };
      }
      if (signal.aborted) return;
      pose = relativePose(pose, reference.current?.ratio);
      function remember(src: string) {
        if (
          pose.direction === "front" &&
          pose.pitchRatio != null &&
          !reference.current
        )
          reference.current = { src, ratio: pose.pitchRatio };
        setResults((old) => new Map(old).set(src, pose.direction));
      }
      if (photo) {
        remember(photo);
      } else {
        if (document.hidden || !player || player.paused || !player.srcObject)
          return;
        show(pose);
        const candidate = captureCandidate(pose, remaining);
        if (stable(candidate) && image && !photos.includes(image)) {
          const best = previous && !photos.includes(previous.image) &&
            (previous.pose.quality ?? 0) > (pose.quality ?? 0) ? previous : {image,pose};
          const captured = best.image;
          pose = best.pose;
          remember(captured);
          add(captured);
          return;
        }
        previous = candidate && image ? {image,pose} : undefined;
        timer = window.setTimeout(
          check,
          pose.direction === "unavailable" ? 2500 : 500,
        );
      }
    }
    timer = window.setTimeout(check, 40);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [active, photos, player, results, busy, add]);
  return { setPlayer, live: player ? live : undefined, results };
}
