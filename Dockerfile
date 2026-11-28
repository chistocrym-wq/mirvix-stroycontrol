FROM python:3.11-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl unzip ffmpeg && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir vosk==0.3.45 gunicorn==23.0.0
RUN mkdir -p /opt/models && curl -fL --retry 2 --max-time 180 https://alphacephei.com/vosk/models/vosk-model-small-ru-0.22.zip -o /tmp/ru.zip && unzip -q /tmp/ru.zip -d /opt/models && rm /tmp/ru.zip
RUN useradd --uid 10001 --create-home mira
WORKDIR /app
COPY index.html mira-voice.js stt_server.py ./
USER 10001
EXPOSE 8080
CMD ["gunicorn","--bind","0.0.0.0:8080","--workers","1","--threads","4","--timeout","45","--limit-request-line","2048","--limit-request-fields","40","--limit-request-field_size","4096","stt_server:app"]
