# The central service. Build from the repository's root folder.
FROM node:24-slim AS build
WORKDIR /src
COPY . .
RUN npm ci --no-audit --no-fund && npm run build
# The kiosk software, signed. The key is only here for this one command, and never in the image.
# Docker doesn't notice a changed secret, but it does notice the public half, so this runs again.
ARG BILLBOARD_RELEASE_PUBLIC_KEY=
RUN --mount=type=secret,id=billboard_release_key \
  BILLBOARD_RELEASE_KEY_FILE=/run/secrets/billboard_release_key BILLBOARD_RELEASE_PUBLIC_KEY="$BILLBOARD_RELEASE_PUBLIC_KEY" \
  node scripts/downloads.mjs dist/downloads

FROM node:24-slim
ENV NODE_ENV=production BILLBOARD_DATA_DIR=/data BILLBOARD_HOST=0.0.0.0 BILLBOARD_PORT=3000
COPY --from=build /src/dist /app
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD ["node", "-e", "fetch('http://localhost:3000/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "/app/central.js"]
