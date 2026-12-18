FROM python:3.11-slim-bookworm
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /workspace
RUN apt-get update && apt-get install --no-install-recommends -y ffmpeg && rm -rf /var/lib/apt/lists/*
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY digitalHuman ./digitalHuman
COPY configs ./configs
COPY main.py ./
RUN mkdir outputs logs && chown 10001:10001 outputs logs
USER 10001:10001
CMD ["python","-m","uvicorn","digitalHuman.server.router:app","--host","0.0.0.0","--port","8880"]
