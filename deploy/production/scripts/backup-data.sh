#!/bin/sh
set -eu

backup_root="/opt/attunement-insight/backups"
timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
archive_path="$backup_root/attunement-insight-data-$timestamp.tgz"

install -m 0750 -d "$backup_root"
tar -C /opt/attunement-insight -czf "$archive_path" data
chown root:root "$archive_path"
chmod 0640 "$archive_path"

find "$backup_root" -maxdepth 1 -type f -name 'attunement-insight-data-*.tgz' -printf '%T@ %p\n' \
  | sort -rn \
  | awk 'NR > 3 { $1 = ""; sub(/^ /, ""); print }' \
  | xargs -r rm -f
