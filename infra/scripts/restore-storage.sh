#!/usr/bin/env bash
# P5.23 / O5 — Restore & verify `cvc-private` S3 bucket from an encrypted `.cvcbk` archive.
# Usage: ./infra/scripts/restore-storage.sh backups/cvc-private-YYYYMMDD-HHMMSS.cvcbk
set -euo pipefail

ARCHIVE="${1:-}"
if [[ -z "$ARCHIVE" || ! -f "$ARCHIVE" ]]; then
  echo "Usage: $0 <path-to-cvc-private-backup.cvcbk>" >&2
  exit 1
fi

if [[ -f "$ARCHIVE.sha256" ]]; then
  echo "==> Verifying archive SHA-256 checksum"
  sha256sum -c "$ARCHIVE.sha256"
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-$ROOT/infra/docker-compose.prod.yml}"
ENV_ARGS=()
if [[ -f "$ROOT/.env" ]]; then
  ENV_ARGS=(--env-file "$ROOT/.env")
fi
COMPOSE=(docker compose "${ENV_ARGS[@]}" -f "$COMPOSE_FILE")

echo "==> Restoring cvc-private objects from $ARCHIVE"
cat "$ARCHIVE" | "${COMPOSE[@]}" exec -T api node -e '
const fs = require("node:fs");
const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("./dist/app.module");
const { StorageBackupService } = require("./dist/files/storage-backup.service");
(async () => {
  const archive = fs.readFileSync(0);
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
  const svc = app.get(StorageBackupService);
  const res = await svc.restorePrivateBucketBackup(archive, { overwrite: true });
  console.log(JSON.stringify(res));
  await app.close();
})().catch((err) => { console.error(err); process.exit(1); });
'
echo "==> Restore & SHA-256 verification succeeded"
