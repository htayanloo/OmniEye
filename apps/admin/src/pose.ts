export const directions = {
  front: "Front",
  right: "Right",
  left: "Left",
  up: "Up",
  down: "Down",
  down_left: "Down and left",
  down_right: "Down and right",
  far_left: "Further left",
  far_right: "Further right",
};
export const labels = {
  ...directions,
  none: "Face not found",
  multiple: "Multiple faces in frame",
  unknown: "Unknown angle",
  unavailable: "Not checked",
};
export type Direction = keyof typeof labels;

export function poseProgress(
  photos: string[],
  results: ReadonlyMap<string, Direction>,
) {
  const covered = new Set(photos.map((src) => results.get(src)));
  const remaining = Object.keys(directions).filter(
    (key) => !covered.has(key as keyof typeof directions),
  );
  return { covered, remaining };
}

export type Pose = {
  direction: Direction;
  quality?: number;
  pitchRatio?: number | null;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
};

export function captureCandidate(
  { direction, x, y, width, height }: Pose,
  remaining: string[],
) {
  if (
    !remaining.includes(direction) ||
    x === undefined ||
    y === undefined ||
    !width ||
    !height
  )
    return;
  // Leave room around the detected face and skip distant or clipped faces.
  if (
    width >= 0.14 &&
    height >= 0.18 &&
    x > 0.01 &&
    y > 0.01 &&
    x + width < 0.99 &&
    y + height < 0.99
  )
    return direction;
}

export function stableCapture() {
  let previous: Direction | undefined;
  return (candidate?: Direction) => {
    const ready = candidate !== undefined && previous === candidate;
    previous = candidate;
    return ready;
  };
}

// Nose height relative to the eye-to-mouth distance, not an angle in degrees.
export function relativePose(pose: Pose, front?: number): Pose {
  if (
    pose.direction !== "front" ||
    pose.pitchRatio == null ||
    front === undefined
  )
    return pose;
  if (pose.pitchRatio <= Math.min(0.56, front - 0.065))
    return { ...pose, direction: "up" };
  return pose;
}
