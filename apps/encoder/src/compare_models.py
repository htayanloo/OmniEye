"""Offline gallery/query comparison. No database or image export."""
import argparse
from pathlib import Path
import time
import numpy as np
from encode import Encoder, Rejected, MODEL
from overhead import Overhead, fingerprint


def images(folder):
    for path in sorted(folder.glob("*/*")):
        if path.suffix.lower() in (".jpg",".jpeg",".png"):
            yield path.parent.name, path.read_bytes()


def evaluate(encoder, root, threshold):
    gallery = {}
    rejected = 0
    for name,jpeg in images(root/"gallery"):
        try:
            gallery.setdefault(name,[]).append(encoder(jpeg))
        except Rejected:
            rejected += 1
    gallery = {k:np.asarray(v) for k,v in gallery.items() if v}
    if not gallery:
        raise ValueError("No usable gallery photos")
    labels = {p.name for p in (root/"gallery").iterdir() if p.is_dir()}
    stats = dict(rejected_gallery=rejected,known=0,unknown=0,correct=0,wrong_id=0,
                 false_accept=0,no_single_face=0)
    timings = []
    for name,jpeg in images(root/"query"):
        known = name in labels
        stats["known" if known else "unknown"] += 1
        start = time.perf_counter()
        try:
            feature = encoder(jpeg, live=True)
        except Rejected:
            stats["no_single_face"] += 1
            continue
        finally:
            timings.append((time.perf_counter()-start)*1000)
        scores = sorted(((float((matrix@feature).max()),key) for key,matrix in gallery.items()), reverse=True)
        score,person = scores[0]
        if score>=threshold and (len(scores)==1 or score-scores[1][0]>=.05):
            stats["correct" if person==name else "wrong_id" if known else "false_accept"] += 1
    if not timings:
        raise ValueError("Provide query/<person>/*.jpg")
    return dict(stats,median_ms=round(float(np.median(timings)),2))


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("samples",type=Path)
    parser.add_argument("--models",type=Path,default=Path("/models"))
    parser.add_argument("--arcface",type=float)
    parser.add_argument("--adaface",type=float)
    parser.add_argument("--sface",type=float,default=.55)
    args = parser.parse_args()
    if MODEL!="sface":
        parser.error("Run comparison from the baseline SFace configuration")
    encoder = Encoder()
    for model in ("sface","arcface","adaface"):
        threshold = getattr(args,model)
        if threshold is None:
            continue
        if not 0<threshold<=1:
            parser.error("Provide thresholds in (0,1]")
        if model!="sface":
            digest = fingerprint([args.models/(n+".onnx") for n in ("scrfd",model)])
            print(model,"FACE_FINGERPRINT="+digest)
            encoder.overhead = Overhead(encoder.cv,args.models,model,1,digest)
        print(model, evaluate(encoder,args.samples,threshold))
