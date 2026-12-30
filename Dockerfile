# One image: the website, the admin, the shop and rider apps, and the background work.
FROM node:24-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS packages
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM base AS build
# The platform's own website is made while building, so its name, address and company details have to be known by now.
# docker-compose.yml passes them from .env. After changing one of them, run "docker compose up -d --build" again.
ARG APP_URL=http://localhost:3000
ARG PLATFORM_DOMAIN=localhost
ARG PLATFORM_NAME=Storely
ARG SUPPORT_EMAIL=support@example.com
ARG COMPANY_NAME=
ARG COMPANY_ADDRESS=
ARG COMPANY_STATE=
ARG COMPANY_GSTIN=
ARG COMPANY_PHONE=
ARG COMPANY_OFFICER=
# Only whether there is an assistant, for the price list. The key itself never goes into the image.
ARG HAS_ASSISTANT=
ENV APP_URL="$APP_URL" PLATFORM_DOMAIN="$PLATFORM_DOMAIN" PLATFORM_NAME="$PLATFORM_NAME" SUPPORT_EMAIL="$SUPPORT_EMAIL" COMPANY_NAME="$COMPANY_NAME" COMPANY_ADDRESS="$COMPANY_ADDRESS" COMPANY_STATE="$COMPANY_STATE" COMPANY_GSTIN="$COMPANY_GSTIN" COMPANY_PHONE="$COMPANY_PHONE" COMPANY_OFFICER="$COMPANY_OFFICER" HAS_ASSISTANT="$HAS_ASSISTANT" BUILD_STANDALONE=1 PROXY_COMPRESSES=1
COPY --from=packages /app/node_modules ./node_modules
COPY . .
RUN npx next build

FROM base AS app
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 UPLOAD_DIR=/data/uploads
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
# For the "migrate" step in docker-compose.yml, which runs from this same image.
COPY --from=build --chown=node:node /app/db ./db
COPY --from=build --chown=node:node /app/scripts ./scripts
COPY --from=build --chown=node:node /app/src/core ./src/core
RUN mkdir -p /data/uploads && chown -R node:node /data
USER node
EXPOSE 3000
VOLUME /data/uploads
HEALTHCHECK --interval=20s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:3000/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "server.js"]
