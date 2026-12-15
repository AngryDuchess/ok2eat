# One container: the Next.js server and, beside it, the Python label service it calls on
# 127.0.0.1:8765. Everything the app writes lives in /data (a volume); see deploy/start.sh.

FROM node:24-bookworm-slim AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web ./
# the build needs no product data; it is added below, outside web/data
RUN rm -rf data && npm run build

FROM python:3.14-slim-bookworm
ENV NODE_ENV=production PYTHONUNBUFFERED=1 PYTHONIOENCODING=utf-8 PORT=3000
# Node from the same Debian release, so the two runtimes share one image
COPY --from=web /usr/local/bin/node /usr/local/bin/node
RUN apt-get update && apt-get install -y --no-install-recommends libstdc++6 libatomic1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY pipeline/requirements.txt pipeline/requirements.txt
RUN pip install --no-cache-dir -r pipeline/requirements.txt
COPY pipeline/src pipeline/src
COPY pipeline/ontology pipeline/ontology
COPY --from=web /app/web web
COPY web/data/ seed/
COPY deploy/start.sh start.sh
RUN chmod +x start.sh && ln -s /data web/data

EXPOSE 3000
CMD ["./start.sh"]
