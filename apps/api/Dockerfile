FROM node:24-alpine
WORKDIR /app
RUN apk add --no-cache wget
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY packages/engine/package.json packages/engine/package.json
COPY packages/ui/package.json packages/ui/package.json
COPY packages/sdk-node/package.json packages/sdk-node/package.json
COPY packages/sdk-next/package.json packages/sdk-next/package.json
COPY apps/edge/package.json apps/edge/package.json
COPY packages/snippet/package.json packages/snippet/package.json
COPY examples/express/package.json examples/express/package.json
RUN npm ci --omit=dev
COPY apps/api apps/api
COPY packages packages
ENV NODE_ENV=production
ENV NODE_OPTIONS=--max-old-space-size=128
USER node
EXPOSE 3100
HEALTHCHECK --interval=15s --timeout=3s --retries=8 CMD wget -qO- http://127.0.0.1:3100/health || exit 1
CMD ["node", "--experimental-strip-types", "apps/api/src/server.ts"]
