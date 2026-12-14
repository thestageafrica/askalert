# AskAlert document scanner: ClamAV plus a small HTTP app.
# Build from this folder:  docker build -t askalert-scanner apps/scanner
# No npm packages are installed in the final image.

FROM node:22-alpine AS build
WORKDIR /build
# Without "type": "module" tsc reads the sources as CommonJS and fails. The repo's package.json is
# not copied: npm cannot install its "workspace:" dependency.
RUN echo '{"type":"module"}' > package.json
RUN npm install --no-save --no-audit --no-fund typescript@5.8.3 @types/node@22
COPY tsconfig.build.json ./
COPY src ./src
RUN npx tsc -p tsconfig.build.json

FROM alpine:3.21
RUN apk add --no-cache clamav clamav-daemon freshclam nodejs tini
COPY clamd.conf /etc/clamav/clamd.conf
COPY freshclam.conf /etc/clamav/freshclam.conf
COPY entrypoint.sh /entrypoint.sh
COPY --from=build /build/dist /app/dist
# Files checked out on Windows may have CRLF line endings. Remove them.
RUN sed -i 's/\r$//' /entrypoint.sh /etc/clamav/clamd.conf /etc/clamav/freshclam.conf \
  && chmod +x /entrypoint.sh \
  && echo '{"type":"module"}' > /app/package.json
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["/sbin/tini", "--", "/entrypoint.sh"]
