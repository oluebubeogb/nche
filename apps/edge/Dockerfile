FROM node:24-alpine
WORKDIR /app
RUN apk add --no-cache wget
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/edge/package.json apps/edge/package.json
COPY packages/engine/package.json packages/engine/package.json
COPY packages/ui/package.json packages/ui/package.json
COPY packages/sdk-node/package.json packages/sdk-node/package.json
COPY packages/sdk-next/package.json packages/sdk-next/package.json
COPY packages/snippet/package.json packages/snippet/package.json
COPY examples/express/package.json examples/express/package.json
RUN npm ci --omit=dev
COPY apps/edge apps/edge
COPY packages packages
ENV NODE_ENV=production
ENV NODE_OPTIONS=--max-old-space-size=112
USER node
EXPOSE 8088 8089
HEALTHCHECK --interval=15s --timeout=3s --retries=8 CMD wget -qO- http://127.0.0.1:8089/healthz || exit 1
CMD ["node", "apps/edge/src/server.ts"]
