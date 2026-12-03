#!/bin/sh
# Starts ClamAV, then the AskAlert scanner app. If the app stops, the container stops
# and Fly restarts it.
set -eu

mkdir -p /run/clamav /var/lib/clamav
chown clamav:clamav /run/clamav /var/lib/clamav

# clamd cannot start without signatures, so fetch them first.
if ! ls /var/lib/clamav/main.c*d >/dev/null 2>&1; then
  echo "Downloading virus signatures"
  freshclam --config-file=/etc/clamav/freshclam.conf
fi

freshclam --daemon --foreground --config-file=/etc/clamav/freshclam.conf &
clamd --config-file=/etc/clamav/clamd.conf &

exec node /app/dist/index.js
