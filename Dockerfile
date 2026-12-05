# syntax=docker/dockerfile:1

# ---------- base: Node + pnpm (fijado a la version de package.json) ----------
FROM node:24-slim AS base

ENV PNPM_HOME=/pnpm \
    COREPACK_HOME=/corepack \
    PATH=/pnpm:$PATH

RUN corepack enable \
    && corepack prepare pnpm@11.9.0 --activate \
    && chmod -R a+rX /corepack

WORKDIR /app

COPY package.json pnpm-lock.yaml ./

# ---------- deps: todas las dependencias, para compilar ----------
FROM base AS deps

RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile

# ---------- build: compila TypeScript a dist/ ----------
FROM deps AS build

COPY tsconfig.json ./
COPY src ./src

RUN pnpm run build

# ---------- prod-deps: solo dependencias de produccion ----------
FROM base AS prod-deps

RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod

# ---------- runtime: imagen final ----------
FROM base AS runtime

ENV NODE_ENV=production

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*

COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node migrations ./migrations

USER node

EXPOSE 8001

# API + worker en el mismo contenedor (script "start" de package.json).
# Para separarlos: `pnpm run api` o `pnpm run worker`.
CMD ["pnpm", "start"]
