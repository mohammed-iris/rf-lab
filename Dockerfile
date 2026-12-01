# RF Lab: one small image, web app on port 9800.
#   docker run -p 9800:9800 ghcr.io/mohammed-iris/rf-lab
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 RF_LAB_PORT=9800
WORKDIR /opt/rf-lab
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt \
 && useradd -u 1000 -M -d /tmp rflab
COPY app ./app
USER 1000
EXPOSE 9800
HEALTHCHECK --interval=60s --timeout=5s --start-period=20s CMD ["python", "-m", "app", "health"]
ENTRYPOINT ["python", "-m", "app"]
CMD ["serve"]
