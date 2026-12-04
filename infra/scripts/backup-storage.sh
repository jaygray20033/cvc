#!/usr/bin/env bash
# P5.23 / O5 — Off-host AES-256-GCM encrypted backup of the `cvc-private` S3 bucket.
# Produces `backups/cvc-private-<stamp>.cvcbk` + `.sha256` and, when
# OFFHOST_BACKUP_TARGET is set (e.g. rclone remote `offhost:cvc-backups` or
# `user@backup-host:/srv/cvc-backups`), ships the encrypted archive off-host.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-$ROOT/infra/docker-compose.prod.yml}"
ENV_ARGS=()
if [[ -f "$ROOT/.env" ]]; then
  ENV_ARGS=(--env-file "$ROOT/.env")
fi
COMPOSE=(docker compose "${ENV_ARGS[@]}" -f "$COMPOSE_FILE")

STAMP="$(date +%Y%m%d-%H%M%S)"
mkdir -p "$ROOT/backups"
OUT="$ROOT/backups/cvc-private-$STAMP.cvcbk"

echo "==> Exporting encrypted cvc-private backup to $OUT"
"${COMPOSE[@]}" exec -T api node -e '
const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("./dist/app.module");
const { StorageBackupService } = require("./dist/files/storage-backup.service");
(async () => {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
  const svc = app.get(StorageBackupService);
  const res = await svc.createPrivateBucketBackup({ encrypt: true });
  process.stdout.write(res.archive);
  console.error(JSON.stringify({ objectCount: res.objectCount, totalBytes: res.totalBytes, manifestSha256: res.manifestSha256 }));
  await app.close();
})().catch((err) => { console.error(err); process.exit(1); });
' > "$OUT"

sha256sum "$OUT" > "$OUT.sha256"
echo "==> Encrypted backup written: $OUT ($(wc -c < "$OUT") bytes)"

if [[ -n "${OFFHOST_BACKUP_TARGET:-}" ]]; then
  echo "==> Syncing encrypted archive off-host to $OFFHOST_BACKUP_TARGET"
  if command -v rclone >/dev/null 2>&1 && [[ "$OFFHOST_BACKUP_TARGET" == *:* ]]; then
    rclone copy "$OUT" "$OFFHOST_BACKUP_TARGET"
    rclone copy "$OUT.sha256" "$OFFHOST_BACKUP_TARGET"
  else
    scp "$OUT" "$OUT.sha256" "$OFFHOST_BACKUP_TARGET"
  fi
  echo "==> Off-host upload complete"
fi
