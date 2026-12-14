FROM node:24-bookworm-slim

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    DB_PATH=/data/reference.sqlite

WORKDIR /app

COPY --chown=node:node package.json ./
COPY --chown=node:node core ./core
COPY --chown=node:node server ./server
COPY --chown=node:node db ./db
COPY --chown=node:node scripts ./scripts

RUN mkdir -p /data && chown node:node /data

USER node
VOLUME ["/data"]
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8080/healthz').then((response) => { if (!response.ok) process.exit(1); }).catch(() => process.exit(1));"]

CMD ["node", "server/start.mjs"]
