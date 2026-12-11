FROM node:22-bookworm-slim AS frontend
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ .
RUN npm run build

FROM python:3.12-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-deu tesseract-ocr-eng ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY backend/requirements.txt .
RUN pip install torch==2.8.0 torchvision==0.23.0 --index-url https://download.pytorch.org/whl/cpu \
    && pip install -r requirements.txt torch==2.8.0 torchvision==0.23.0 \
        'docling-slim[convert-core,format-pdf,models-local]==2.158.0' 'opencv-python-headless==4.13.0.92'
RUN HF_HUB_DISABLE_XET=1 HF_HUB_DISABLE_TELEMETRY=1 python -c \
    'from pathlib import Path; from docling.utils.model_downloader import download_models; download_models(Path("/opt/docling-models"), with_form_field_classifier=False, with_code_formula=False, with_picture_classifier=False, with_rapidocr=False)'
RUN groupadd -g 10001 knowledge && useradd --no-log-init -u 10001 -g 10001 knowledge && mkdir -p /data/files /data/models && chown -R knowledge:knowledge /data
COPY backend/ .
COPY --from=frontend /build/dist /app/static
ARG KH_UPDATED_AT=
RUN python release.py
USER 10001:10001
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
