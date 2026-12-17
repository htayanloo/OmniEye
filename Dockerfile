FROM node:24-bookworm-slim AS web
WORKDIR /web
COPY apps/admin/package*.json ./
RUN npm install --no-audit --no-fund
COPY apps/admin/ .
RUN npm test && npm run build

FROM rust:1-bookworm AS cpu
WORKDIR /code
COPY Cargo.toml Cargo.lock ./
COPY apps/vision apps/vision
RUN cargo build --release --locked

FROM debian:bookworm-slim AS vision
COPY --from=cpu /code/target/release/omnieye-vision /usr/local/bin/
USER 10001
ENTRYPOINT ["omnieye-vision"]

FROM rust:1-bookworm AS backend
WORKDIR /code/apps/api
COPY apps/api/ .
COPY apps/encoder/src/model_version.txt /code/apps/encoder/src/model_version.txt
RUN cargo build --release

FROM backend AS tests
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
COPY --from=cpu /code /code
COPY --from=web /web/dist/console.html /tmp/index.html
RUN cargo test --no-run && cd /code && cargo test --locked --no-run
CMD ["sh","-ec","cargo test --offline -- --include-ignored && cd /code && cargo test --locked --offline"]

FROM python:3.12-slim-bookworm AS encoder
WORKDIR /encoder
ENV MPLCONFIGDIR=/tmp/matplotlib PYTHONDONTWRITEBYTECODE=1 OPENBLAS_NUM_THREADS=1 OPENCV_IO_MAX_IMAGE_PIXELS=16777216
RUN apt-get update && apt-get install -y --no-install-recommends curl libglib2.0-0 libgomp1 && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir numpy==2.2.6 opencv-python-headless==4.11.0.86 'psycopg[binary]==3.2.9' \
    openvino==2025.3.0 defusedxml==0.7.1 matplotlib==3.10.3 'pillow>=9.4' pyyaml scipy==1.15.3
# Supervision declares the desktop OpenCV wheel. Keep the headless cv2 above.
RUN pip install --no-cache-dir --no-deps supervision==0.25.0
RUN base=https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models && \
    curl -fsSL --retry 3 "$base/object_detection_nanodet/object_detection_nanodet_2022nov.onnx" -o nanodet.onnx && \
    echo '4b82da9944b88577175ee23a459dce2e26e6e4be573def65b1055dc2d9720186  nanodet.onnx' | sha256sum -c - && \
    curl -fsSL --retry 3 "$base/face_detection_yunet/face_detection_yunet_2023mar.onnx" -o yunet.onnx && \
    curl -fsSL --retry 3 "$base/face_recognition_sface/face_recognition_sface_2021dec.onnx" -o sface.onnx && \
    echo '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4  yunet.onnx' | sha256sum -c - && \
    echo '0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79  sface.onnx' | sha256sum -c -
COPY apps/encoder/src/ .
USER 10001
RUN python -m unittest
CMD ["python", "encode.py"]

FROM encoder AS runtime
USER root
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg curl && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/omnieye
COPY --from=backend /code/apps/api/target/release/omnieye-api /usr/local/bin/
COPY --from=web /web/dist/ ./public/
RUN sed -i 's|<meta charset="utf-8" />|<meta charset="utf-8" /><meta name="omnieye-api" content="enabled">|' public/console.html && rm public/OmniEye.html
USER 10001
CMD ["omnieye-api"]

