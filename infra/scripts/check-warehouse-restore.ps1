# Dev only. Neither the SQL nor its compressed copy is written to the host.
$ErrorActionPreference = 'Stop'
$compose = Join-Path $PSScriptRoot '../docker-compose.dev.yml'
$sql = 'CHECKSUM TABLE warehouse_suppliers,warehouse_contacts,warehouse_quote_histories,warehouse_product_specs,sourcing_staff_profiles,warehouse_access,audit_logs; SELECT TRIGGER_NAME FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() ORDER BY TRIGGER_NAME'
$before = docker compose -f $compose exec -T mysql sh -ec 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -N "$MYSQL_DATABASE" -e "$1"' sh $sql
if ($LASTEXITCODE -or $before.Count -le 7 -or ($before -match 'NULL')) { throw 'Dev checksum failed' }
$restore = @'
set -euo pipefail
base64 -d | gzip -dc > /tmp/snapshot.sql
mysqld --initialize-insecure --user=mysql --datadir=/var/lib/mysql 2>/tmp/init.log
mysqld --user=mysql --skip-networking --socket=/tmp/check.sock --log-error=/tmp/check.log --daemonize
mysql -uroot -S /tmp/check.sock -e "CREATE DATABASE cvc; CREATE USER 'cvc'@'%' ACCOUNT LOCK; GRANT ALL ON cvc.* TO 'cvc'@'%'"
# MySQL 8.4 dumps a trailing semicolon inside the executable comment for
# single-statement SIGNAL triggers. Strip only that delimiter on restore.
sed '/^\/\*!50003 CREATE.*TRIGGER .*FOR EACH ROW SIGNAL /s/; \*\/;;$/ *\/;;/' /tmp/snapshot.sql | mysql -uroot -S /tmp/check.sock cvc
mysql -uroot -S /tmp/check.sock -N cvc -e "$1"
'@
$after = docker compose -f $compose exec -T mysql bash -ec 'set -o pipefail; MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysqldump -uroot --single-transaction --skip-add-drop-table --hex-blob --set-gtid-purged=OFF "$MYSQL_DATABASE" | gzip | base64' |
  docker run --rm -i --network none --tmpfs /var/lib/mysql --tmpfs /tmp --entrypoint bash mysql:8.4 -c ($restore.Replace("`r",'')) sh $sql
if ($LASTEXITCODE -or !$after -or (Compare-Object $before $after)) { throw 'Restore failed or dev data changed during snapshot' }
Write-Output 'PASS: isolated MySQL restore, seven matching warehouse and audit checksums'
