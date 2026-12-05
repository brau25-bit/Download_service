FROM node:24-slim

WORKDIR /app

RUN corepack enable

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*

COPY package.json pnpm-lock.yaml tsconfig.json ./

RUN pnpm install --frozen-lockfile

COPY src ./src
COPY migrations ./migrations

RUN pnpm run build