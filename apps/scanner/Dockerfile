# AskAlert document scanner: ClamAV plus a small HTTP app.
# Build from this folder:  docker build -t askalert-scanner apps/scanner
# The final image holds two pinned packages and what they need (image/package-lock.json). The build stops when one of them
# has a licence that is neither permissive nor approved in licences.json.

FROM node:22-alpine AS build
WORKDIR /build
# Without "type": "module" tsc reads the sources as CommonJS and fails. The repo's package.json is
# not copied: npm cannot install its "workspace:" dependency.
RUN echo '{"type":"module"}' > package.json
RUN npm install --no-save --no-audit --no-fund typescript@5.8.3 @types/node@22
COPY tsconfig.build.json ./
COPY image/package.json image/package-lock.json ./image/
# npm also brings sharp's WebAssembly copy, which this image never uses and which has its own LGPL parts: it is taken out, with
# the two packages only it needs, so the one approved exception (libvips) is all there is.
RUN cd image && npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
  && rm -rf node_modules/@img/sharp-wasm32 node_modules/@emnapi node_modules/tslib
COPY check-licences.mjs licences.json ./
RUN node check-licences.mjs image/node_modules
# The compiler looks for the packages next to the sources.
RUN cp -r image/node_modules/. node_modules/
COPY src ./src
RUN npx tsc -p tsconfig.build.json

FROM alpine:3.21
RUN apk add --no-cache clamav clamav-daemon freshclam nodejs tini
COPY clamd.conf /etc/clamav/clamd.conf
COPY freshclam.conf /etc/clamav/freshclam.conf
COPY entrypoint.sh /entrypoint.sh
COPY --from=build /build/dist /app/dist
COPY --from=build /build/image/node_modules /app/node_modules
# Stops the build when the native code cannot start on this system.
RUN cd /app && node --input-type=module -e "await import('./dist/photo.js'); console.log('photo step starts')"
# Files checked out on Windows may have CRLF line endings. Remove them.
RUN sed -i 's/\r$//' /entrypoint.sh /etc/clamav/clamd.conf /etc/clamav/freshclam.conf \
  && chmod +x /entrypoint.sh \
  && echo '{"type":"module"}' > /app/package.json
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["/sbin/tini", "--", "/entrypoint.sh"]
