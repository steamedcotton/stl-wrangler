FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/server/package.json packages/server/
COPY packages/web/package.json packages/web/
# better-sqlite3 bundles its binaries, but npm would still run node-gyp, which needs Python.
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build

# Only what the server needs at run time: the frontend's packages are bundled into its dist.
FROM node:24-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/server/package.json packages/server/
COPY packages/web/package.json packages/web/
RUN npm ci --ignore-scripts --omit=dev -w @stl-wrangler/server

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4321 STL_LIBRARY=/library
COPY --from=deps /app ./
COPY --from=build /app/packages/server/dist packages/server/dist
COPY --from=build /app/packages/web/dist packages/web/dist
COPY packages/server/drizzle packages/server/drizzle
# Run as whoever owns the library (`--user`), so that files the app creates belong to them.
USER node
EXPOSE 4321
HEALTHCHECK --interval=30s --timeout=3s CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/api/health').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "packages/server/dist/main.js"]
