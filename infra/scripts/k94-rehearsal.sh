#!/usr/bin/env bash
# Inside the isolated MySQL 8.4 QA container only. Never restore into an existing schema.
set -euo pipefail
umask 077
[[ ${K94_QA_ONLY:-} == k93before && ${MYSQL_DATABASE:-} == k92 ]] || exit 64
export MYSQL_PWD="${MYSQL_ROOT_PASSWORD:?}"
export LC_ALL=C
mode=${1:?prepare, verify or rollback}
run=${2:?unique QA run id}
[[ $run =~ ^[a-z0-9]{1,16}$ ]] || exit 64
work="/tmp/k94-$run"
old=k93before
up="k94_${run}_up"
back="k94_${run}_back"
sql() { mysql --protocol=socket -uroot --batch --skip-column-names "$@"; }
migrations() {
  local db=$1 total=$2
  [[ $(sql "$db" -e "SELECT COUNT(*) FROM _prisma_migrations") == "$total" ]]
  [[ $(sql "$db" -e "SELECT COUNT(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL") == "$total" ]]
}
# Compare each original column including NULLs and binary data. Ignore new columns.
fingerprint() {
  local db=$1
  sql "$db" < "$work/rows.sql" | sort | sha256sum
}
compare_rows() {
  [[ -s "$work/original.sha256" && -s "$1" ]] || exit 1
  if [[ $(cat "$work/original.sha256") != "$(cat "$1")" ]]; then
    echo "Original rows differ. Check data and writes before proceeding." >&2
    exit 1
  fi
}
restore_fresh() {
  local db=$1
  (cd "$work" && sha256sum -c snapshot.sha256 && gzip -t snapshot.sql.gz)
  sql -e "CREATE DATABASE \`$db\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"
  gzip -dc "$work/snapshot.sql.gz" | sql "$db"
  migrations "$db" 68
  [[ $(sql "$db" -e 'SELECT COUNT(*) FROM information_schema.triggers WHERE trigger_schema=DATABASE()') == "$(cat "$work/triggers")" ]]
  fingerprint "$db" > "$work/$db.sha256"
  compare_rows "$work/$db.sha256"
  echo "$db restored and checked"
}
case "$mode" in
  prepare)
    migrations "$old" 68
    mkdir "$work"
    [[ $(sql "$old" -e "SELECT COUNT(*) FROM sourcing_option_proposals WHERE status='PUBLISHED'") -gt 0 ]]
    sql "$old" -e 'SELECT COUNT(*) FROM information_schema.triggers WHERE trigger_schema=DATABASE()' > "$work/triggers"
    sql "$old" --raw > "$work/rows.sql" <<'SQL'
SET SESSION group_concat_max_len=1000000;
SELECT CONCAT('SELECT ', QUOTE(table_name), ',',
 GROUP_CONCAT(CONCAT('HEX(CAST(`',column_name,'` AS BINARY))') ORDER BY ordinal_position),
 ' FROM `',table_name,'`;')
FROM information_schema.columns
WHERE table_schema=DATABASE() AND table_name <> '_prisma_migrations'
GROUP BY table_name;
SQL
    [[ $(wc -l < "$work/rows.sql") -eq 167 ]]
    fingerprint "$old" > "$work/original.sha256"
    MYSQL_DATABASE=$old bash "$(dirname "$0")/mysql-snapshot.sh" > "$work/snapshot.sql.gz"
    (cd "$work" && sha256sum snapshot.sql.gz > snapshot.sha256)
    restore_fresh "$up"
    ;;
  verify)
    migrations "$up" 81
    fingerprint "$up" > "$work/upgraded.sha256"
    compare_rows "$work/upgraded.sha256"
    echo "$up upgraded, original rows match"
    ;;
  rollback)
    # Recovery must also work when the upgrade itself fails.
    [[ -s "$work/original.sha256" && -s "$work/rows.sql" ]]
    restore_fresh "$back"
    ;;
  *) exit 64 ;;
esac
