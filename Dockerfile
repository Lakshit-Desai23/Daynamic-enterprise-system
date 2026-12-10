# Forma Studio, for a server (Coolify, a VPS or any Docker host).
# Node's built-in SQLite and TypeScript support are all it needs: no npm install, no build step.
FROM node:24-bookworm-slim

ENV NODE_ENV=production \
    PORT=4317 \
    FORMA_DATA_DIR=/data

WORKDIR /app

# Only what the server runs; tests, docs and local data stay out (see .dockerignore).
COPY --chown=node:node package.json ./
COPY --chown=node:node src ./src
COPY --chown=node:node public ./public
COPY --chown=node:node scripts ./scripts

# Databases, uploads, backups and the connector key live in /data: mount a volume there,
# or every redeploy starts from an empty studio.
RUN mkdir -p /data && chown node:node /data
VOLUME ["/data"]

# Never as root.
USER node

EXPOSE 4317

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 4317) + '/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

# Stops cleanly: open jobs finish, the database closes and the runtime lock is released.
STOPSIGNAL SIGTERM
CMD ["node", "src/server.ts"]
