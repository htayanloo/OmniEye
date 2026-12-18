"""Optional local ONNX models. All boxes and landmarks retain source coordinates."""
import hashlib
from pathlib import Path
import numpy as np


def fingerprint(paths):
    digest = hashlib.sha256()
    for path in paths:
        with Path(path).open("rb") as stream:
            digest.update(hashlib.file_digest(stream, "sha256").digest())
    return digest.hexdigest()


def compile_net(path, threads):
    import openvino as ov
    return ov.Core().compile_model(str(path), "CPU", {
        "INFERENCE_NUM_THREADS": threads, "NUM_STREAMS": 1, "INFERENCE_PRECISION_HINT": "f32"})


def letterbox(cv, image, size, pad):
    h,w = image.shape[:2]
    scale = size/max(w,h)
    canvas = np.full((size,size,3),pad,np.uint8)
    width,height = max(1,round(w*scale)),max(1,round(h*scale))
    canvas[:height,:width] = cv.resize(image,(width,height))
    return canvas, scale


def scrfd_rows(outputs, size, threshold):
    # SCRFD_KPS, ordered score heads, distance heads, then landmark heads.
    if len(outputs) not in (9,15):
        raise ValueError("Expected 9 or 15 SCRFD outputs including landmarks")
    n = len(outputs)//3
    rows = []
    for i in range(n):
        stride = 8 << i
        edge = size//stride
        scores = outputs[i].reshape(-1)
        anchors = len(scores)//(edge**2)
        if anchors not in (1,2) or anchors*edge**2 != len(scores):
            raise ValueError("Unexpected SCRFD stride")
        keep = np.flatnonzero(scores>=threshold)
        cells = keep//anchors
        xy = np.column_stack((cells%edge,cells//edge))*stride
        offsets = outputs[i+n].reshape(len(scores),4)[keep]*stride
        landmarks = outputs[i+2*n].reshape(len(scores),10)[keep]*stride + np.tile(xy,(1,5))
        rows.append(np.column_stack((xy-offsets[:,:2], offsets[:,:2]+offsets[:,2:],
                                     landmarks,scores[keep])))
    return np.vstack(rows).astype(np.float32)


class Overhead:
    def __init__(self, cv, folder, model, threads, expected):
        self.cv, self.model = cv,model
        paths = [Path(folder)/f"{name}.onnx" for name in ("scrfd", model)]
        if fingerprint(paths) != expected:
            raise ValueError("Model fingerprint mismatch")
        self.detector, self.recognizer = [compile_net(p,threads) for p in paths]

    def detect(self, image, live):
        cv = self.cv
        frame,scale = letterbox(cv,image,640,0)
        blob = cv.dnn.blobFromImage(frame,1/128,mean=(127.5,)*3,swapRB=True)
        result = self.detector([blob])
        threshold = .5 if live else .65
        faces = scrfd_rows([result[i] for i in range(len(result))],640,threshold)
        if not len(faces):
            return None
        keep = cv.dnn.NMSBoxes(faces[:,:4].tolist(),faces[:,14].tolist(),threshold,.4)
        if not len(keep):
            return None
        faces = faces[np.asarray(keep).ravel()]
        faces[:,:14] /= scale
        return faces

    def feature(self, aligned):
        rgb = self.model=="arcface"
        blob = self.cv.dnn.blobFromImage(aligned,1/127.5,
                                         mean=(127.5,)*3,swapRB=rgb)
        vector = self.recognizer([blob])[0].reshape(-1)
        norm = np.linalg.norm(vector)
        if len(vector)!=512 or not np.isfinite(norm) or norm<1e-8:
            raise ValueError("Expected a finite 512-dimensional embedding")
        return (vector/norm).tolist()


class Yolo:
    """COCO YOLOv8/11, decoded output [1,84,8400], without embedded NMS."""
    def __init__(self, cv, path, threads):
        self.cv, self.net = cv, compile_net(path,threads)

    def __call__(self,image):
        from scene import CLASSES
        cv = self.cv
        frame,scale = letterbox(cv,image,640,114)
        output = self.net([cv.dnn.blobFromImage(frame,1/255,swapRB=True)])[0]
        if output.shape != (1,84,8400):
            raise ValueError("Expected COCO YOLO [1,84,8400]")
        rows = output[0].T
        rows = rows[rows[:,4:].max(axis=1)>.4]
        if not len(rows):
            return []
        boxes = rows[:,:4].copy()/scale
        boxes[:,:2] -= boxes[:,2:]/2
        scores = rows[:,4:].max(axis=1).tolist()
        classes = rows[:,4:].argmax(axis=1).tolist()
        keep = cv.dnn.NMSBoxesBatched(boxes.tolist(),scores,classes,.4,.5)
        h,w = image.shape[:2]
        detections = []
        for i in keep[:50]:
            x,y,bw,bh = map(float,boxes[i])
            left,top = max(x/w,0),max(y/h,0)
            right,bottom = min(1,(x+bw)/w),min(1,(y+bh)/h)
            if right>left and bottom>top:
                detections.append(dict(label=CLASSES[classes[i]],score=scores[i],
                                       x=left,y=top,width=right-left,height=bottom-top))
        return detections
