FROM node:26.14.0-alpine3.25@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb AS base
ARG SOURCE_DATE_EPOCH
ARG TARGETPLATFORM
ENV TARGETPLATFORM=${TARGETPLATFORM:-linux/amd64}

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

COPY . ./app
WORKDIR /app

# Node.js 25 and newer come without corepack: pnpm is installed with npm, at
# the version package.json names.
RUN npm install -g --no-fund --no-audit "$(node -p "require('./package.json').packageManager")"

FROM base AS prod-deps

# better-sqlite3's binding is compiled here from the SQLite source bundled in
# its locked package, against this image's own Node.js headers, rather than
# taken from the prebuilt binaries the package ships. It has no install
# script, so nothing runs at install; the prebuilt binaries are deleted with
# the build leftovers, leaving only the one compiled here. Only node_modules
# leaves this stage.
RUN apk add --no-cache python3 make g++

RUN --mount=type=cache,id=seerr-ai-pnpm,target=/pnpm/store CI=true pnpm install --prod --frozen-lockfile

RUN cd node_modules/better-sqlite3 && \
  rm -rf build && \
  /app/node_modules/.bin/node-gyp rebuild --release --nodedir=/usr/local --force_build=1 && \
  mv build/Release/better_sqlite3.node /tmp/better_sqlite3.node && \
  rm -rf build prebuilds deps src && \
  mkdir -p build/Release && \
  mv /tmp/better_sqlite3.node build/Release/better_sqlite3.node && \
  node -e "new (require('better-sqlite3'))(':memory:').close()"

# Remove large native modules for linux-x64-gnu platform (we use alpine which is musl-based)
# not supported in pnpm for now due to this bug: https://github.com/pnpm/pnpm/issues/9654
RUN du -shL ./node_modules/.pnpm/* | grep '[0-9]M.*' | grep 'linux-x64-gnu@' | awk '{print $2}' | xargs rm -rf
# Remove large module files not needed for production
RUN if [ -d node_modules/.pnpm ]; then \
  find node_modules/.pnpm -type d \( \
  -path "*ace-builds/src-noconflict" -o \
  -path "*ace-builds/src" -o \
  -path "*ace-builds/src-min" -o \
  -path "*country-flag-icons/react" -o \
  -path "*country-flag-icons/string" -o \
  -path "*country-flag-icons/1x1" -o \
  -path "*@heroicons/react/16" \
  \) -exec rm -rf {} + || true; \
  fi
# Build tools that other packages bring along but the running server never
# loads: Next's compiler (next.config is plain JavaScript), and @swc/core,
# ts-node and typescript (the server runs compiled from dist/); node-gyp and
# tar, which only build better-sqlite3 above (node-gyp's undici stays: cheerio
# uses it at runtime, and its file matching stays: TypeORM finds migrations
# with it). Source maps go too: nothing reads them.
RUN rm -rf \
  node_modules/.pnpm/@next+swc-* \
  node_modules/.pnpm/@swc+core* \
  node_modules/.pnpm/ts-node@* \
  node_modules/.pnpm/typescript@* \
  node_modules/.pnpm/node-gyp@* \
  node_modules/.pnpm/tar@* \
  node_modules/node-gyp && \
  find node_modules/.pnpm -name '*.map' -type f -delete

FROM base AS build

ARG COMMIT_TAG
ENV COMMIT_TAG=${COMMIT_TAG}

RUN \
  case "${TARGETPLATFORM}" in \
  'linux/arm64' | 'linux/arm/v7') \
  apk update && \
  apk add --no-cache python3 make g++ gcc libc6-compat bash && \
  npm install --global --ignore-scripts node-gyp@12.4.0 \
  ;; \
  esac

RUN --mount=type=cache,id=seerr-ai-pnpm,target=/pnpm/store CYPRESS_INSTALL_BINARY=0 pnpm install --frozen-lockfile

RUN pnpm build

RUN rm -rf .next/cache && find .next -name '*.map' -type f -delete

FROM node:26.14.0-alpine3.25@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb
ARG SOURCE_DATE_EPOCH
ARG COMMIT_TAG
ENV NODE_ENV=production
ENV COMMIT_TAG=${COMMIT_TAG}

# Alpine's security fixes since the base image was made. build.sh passes
# the day, so they're fetched again on the first build of each day.
ARG ALPINE_FIXES_DAY
RUN : "${ALPINE_FIXES_DAY}" && apk upgrade --no-cache && apk add --no-cache tzdata

# Only node runs here. npm, npx, corepack and yarn come with the base image
# but are never used, so they go, with the packages they bring.
RUN rm -rf \
  /usr/local/lib/node_modules/npm \
  /usr/local/lib/node_modules/corepack \
  /usr/local/bin/npm \
  /usr/local/bin/npx \
  /usr/local/bin/corepack \
  /usr/local/bin/yarn \
  /usr/local/bin/yarnpkg \
  /opt/yarn-*

USER node:node

WORKDIR /app

# Only what runs: not the source in src/ and server/, which is built into
# .next/ and dist/.
COPY --chown=node:node package.json next.config.mjs seerr-api.yml ./
COPY --chown=node:node public ./public
COPY --chown=node:node config ./config
COPY --chown=node:node --from=prod-deps /app/node_modules ./node_modules
COPY --chown=node:node --from=build /app/.next ./.next
COPY --chown=node:node --from=build /app/dist ./dist

RUN touch config/DOCKER && \
  echo "{\"commitTag\": \"${COMMIT_TAG}\"}" > committag.json

EXPOSE 5055

# Node itself rather than through npm: it gets the stop signal directly and
# shuts down cleanly (server/index.ts).
CMD [ "node", "dist/index.js" ]
