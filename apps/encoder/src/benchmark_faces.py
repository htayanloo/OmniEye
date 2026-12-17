"""Time face detectors on the same local images. No upload or image output."""
import argparse
from pathlib import Path
import time
import numpy as np


def yolo_boxes(output, threshold, cv):
    rows = np.asarray(output)
    if rows.ndim != 3 or rows.shape[0] != 1 or rows.shape[-1] != 16:
        raise ValueError("Expected decoded YOLO5Face [1,N,16] xywh,obj,10 landmarks,face")
    rows = rows[0]
    scores = rows[:, 4] * rows[:, 15]
    selected = scores >= threshold
    boxes = rows[selected, :4].copy()
    boxes[:, :2] -= boxes[:, 2:] / 2
    return len(cv.dnn.NMSBoxes(boxes.tolist(), scores[selected].tolist(), threshold, .4)) if len(boxes) else 0


def main():
    import cv2 as cv
    import openvino as ov
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("images", type=Path)
    parser.add_argument("yolo", type=Path)
    parser.add_argument("--threads", type=int, default=1)
    parser.add_argument("--rounds", type=int, default=5)
    parser.add_argument("--confidence", type=float, default=.5)
    args = parser.parse_args()
    cv.setNumThreads(args.threads)
    detector = cv.FaceDetectorYN.create("yunet.onnx", "", (640, 640), .8)
    yolo = ov.Core().compile_model(str(args.yolo), "CPU", {
        "INFERENCE_NUM_THREADS": args.threads, "NUM_STREAMS": 1,
        "INFERENCE_PRECISION_HINT": "f32",
    })

    def yunet(frame):
        _, faces = detector.detect(frame)
        return 0 if faces is None else len(faces)

    def yolo5face(frame):
        data = cv.dnn.blobFromImage(frame, 1/255, swapRB=True)
        return yolo_boxes(yolo([data])[0], args.confidence, cv)

    stats = {"YuNet/OpenCV": [], "YOLO5Face/OpenVINO": []}
    for path in sorted(args.images.iterdir()):
        if path.suffix.lower() not in (".jpg", ".jpeg", ".png"):
            continue
        image = cv.imread(str(path))
        if image is None:
            continue
        h, w = image.shape[:2]
        scale = 640 / max(w, h)
        a, b = round(h*scale), round(w*scale)
        frame = np.full((640, 640, 3), 114, dtype=np.uint8)
        x, y = (640-b)//2, (640-a)//2
        frame[y:y+a, x:x+b] = cv.resize(image, (b, a))
        for name, run in zip(stats, (yunet, yolo5face)):
            run(frame)
            for _ in range(args.rounds):
                start, cpu = time.perf_counter(), time.process_time()
                count = run(frame)
                stats[name].append(((time.perf_counter()-start)*1000,
                                    (time.process_time()-cpu)*1000, count))
    for name, rows in stats.items():
        if not rows:
            parser.error("Provide readable JPEG/PNG files and positive rounds")
        elapsed, cpu, counts = np.asarray(rows).T
        print(f"{name} runs={len(rows)} median_ms={np.median(elapsed):.2f} "
              f"p95_ms={np.percentile(elapsed,95):.2f} cpu_ms={cpu.mean():.2f} "
              f"detections_per_frame={counts.mean():.2f}")


if __name__ == "__main__":
    main()
