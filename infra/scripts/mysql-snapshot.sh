#!/usr/bin/env bash
# Run inside the MySQL 8.4 container. stdout is a compressed SQL stream only.
set -euo pipefail
export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"

# A trailing semicolon in a single SIGNAL statement can terminate CREATE
# inside mysqldump's executable comment. Keep the outer ;; and compound triggers.
mysqldump -uroot --single-transaction --hex-blob --set-gtid-purged=OFF "$MYSQL_DATABASE" \
  | sed '/^\/\*!50003 CREATE.*TRIGGER .*FOR EACH ROW SIGNAL /s/; \*\/;;$/ *\/;;/' \
  | gzip
