#!/bin/sh
# A dump every 6 hours, kept 14 days, optionally copied off-site.
set -u
trap 'exit 0' TERM INT

while true; do
  file="/backups/pixelwar-$(date -u +%Y%m%dT%H%M%SZ).dump"
  # Written under another name first, so a partial dump is never mistaken for a good one.
  if pg_dump -Fc -f "$file.partial" && mv "$file.partial" "$file"; then
    echo "backup ok: $file"
    find /backups -name 'pixelwar-*.dump' -mtime +14 -delete
    if [ -n "${BACKUP_REMOTE:-}" ]; then
      rclone copy "$file" "$BACKUP_REMOTE" && echo "off-site ok" || echo "OFF-SITE BACKUP FAILED" >&2
    fi
    delay=21600
  else
    rm -f "$file.partial"
    echo "BACKUP FAILED, retrying in 10 minutes" >&2
    delay=600
  fi
  sleep "$delay" & wait $!
done
