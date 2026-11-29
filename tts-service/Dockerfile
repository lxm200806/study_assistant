# CPU image: Kokoro-82M (default local TTS backend).
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    HF_HOME=/models

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends espeak-ng libsndfile1 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements-base.txt requirements-kokoro.txt ./
RUN pip install --upgrade pip \
    && pip install torch --index-url https://download.pytorch.org/whl/cpu \
    && pip install -r requirements-base.txt -r requirements-kokoro.txt

# Kokoro's English G2P (misaki) needs a spaCy pipeline. Bake it into the image
# so runtime requests never download it from GitHub. In networks where GitHub is
# blocked, override SPACY_MODEL_URL with a mirror/proxy URL at build time.
ARG SPACY_MODEL_URL=https://github.com/explosion/spacy-models/releases/download/en_core_web_sm-3.8.0/en_core_web_sm-3.8.0-py3-none-any.whl
RUN pip install "${SPACY_MODEL_URL}"

COPY app ./app

RUN mkdir -p /models \
    && useradd --create-home --uid 10001 tts \
    && chown -R tts:tts /app /models

USER tts

EXPOSE 8020

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8020/health', timeout=4)"

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8020"]
