ARG BASE_IMAGE=node:22-alpine

FROM ${BASE_IMAGE} AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY src/react-widgets/package.json src/react-widgets/package-lock.json ./src/react-widgets/
RUN npm ci --prefix src/react-widgets
COPY . .
RUN npm run build:css \
 && cd src/react-widgets \
 && npm run build \
 && npm run build:print-query-board \
 && npm run build:nss-demo \
 && npm run build:site-builder \
 && npm run build:taxonomy-builder

FROM ${BASE_IMAGE} AS runner
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY . .
COPY --from=builder /app/public ./public
# Writable at runtime (mount emptyDirs here with a read-only root fs): data logs config imports tmp
RUN mkdir -p data logs config imports tmp && chown -R 1001:1001 data logs config imports tmp
# Tracked seed data: the PVC mounted at /app/data hides the image copy, so start copies missing files in (never overwrites).
COPY data /app/data-seed
USER 1001
EXPOSE 3000
CMD ["sh", "/app/scripts/docker-seed-start.sh"]
