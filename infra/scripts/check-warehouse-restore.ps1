# Dev only. Neither the SQL nor its compressed copy is written to the host.
$ErrorActionPreference = 'Stop'
$compose = Join-Path $PSScriptRoot '../docker-compose.dev.yml'
$tables = 'warehouse_suppliers,warehouse_contacts,warehouse_quote_histories,warehouse_product_specs,sourcing_staff_profiles,warehouse_access,audit_logs,cn_sourcing_teams,categories,products,supplier_stores,catalog_translations,search_documents,_prisma_migrations'
$sql = "CHECKSUM TABLE $tables; SELECT TRIGGER_NAME FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() ORDER BY TRIGGER_NAME"
$count = $tables.Split(',').Count
$before = docker compose -f $compose exec -T mysql sh -ec 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N "$MYSQL_DATABASE" -e "$1"' sh $sql
if ($LASTEXITCODE -or $before.Count -le $count -or ($before -match 'NULL')) { throw 'Dev checksum failed' }
$restore = @'
set -euo pipefail
base64 -di | gzip -dc > /tmp/snapshot.sql
grep -q '^-- Dump completed on ' /tmp/snapshot.sql
mysqld --initialize-insecure --user=mysql --datadir=/var/lib/mysql 2>/tmp/init.log
mysqld --user=mysql --skip-networking --socket=/tmp/check.sock --log-error=/tmp/check.log --daemonize
mysql -uroot -S /tmp/check.sock -e "CREATE DATABASE cvc; CREATE USER 'cvc'@'%' ACCOUNT LOCK; GRANT ALL ON cvc.* TO 'cvc'@'%'"
mysql -uroot -S /tmp/check.sock cvc < /tmp/snapshot.sql
mysql -uroot -S /tmp/check.sock -N cvc -e "$1"
'@
$snapshot = (Get-Content -Raw (Join-Path $PSScriptRoot 'mysql-snapshot.sh')).Replace("`r",'')
$after = docker compose -f $compose exec -T mysql bash -ec 'set -o pipefail; bash -c "$1" | base64' sh $snapshot |
  docker run --rm -i --network none --tmpfs /var/lib/mysql --tmpfs /tmp --entrypoint bash mysql:8.4 -c ($restore.Replace("`r",'')) sh $sql
if ($LASTEXITCODE -or !$after -or (Compare-Object $before $after)) { throw 'Restore failed or dev data changed during snapshot' }
Write-Output "PASS: isolated MySQL restore, $count matching checksums and $($before.Count - $count) matching trigger names"
