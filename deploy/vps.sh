#!/bin/sh
# Run only on the deployment host. Never connects to SSH or changes firewall/DNS.
set -eu
vps_root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$vps_root"
command=${1:-help}
compose() {
 # Keep VPS/SSH access on 8080 while the local Compose default remains 3000.
 export APP_PORT=8080
 case "$(sed -n 's/^VPS_MODE=//p' .env)" in
  tunnel|external-https) docker compose --env-file .env -f compose.yaml -f deploy/compose.tiny.yaml -f deploy/compose.least-privilege.yaml "$@" ;;
  ''|https) docker compose --env-file .env -f compose.yaml -f deploy/compose.tiny.yaml -f deploy/compose.least-privilege.yaml -f deploy/compose.proxy.yaml "$@" ;;
  *) echo 'VPS_MODE должен быть https, external-https или tunnel.' >&2; exit 1 ;;
 esac
}
docker_ready() { command -v docker >/dev/null || { echo 'Установите Docker Engine и Compose.' >&2; exit 1; }; docker info >/dev/null; docker compose version >/dev/null; }
config() { docker run --rm --user "$(id -u):$(id -g)" --mount "type=bind,src=$vps_root,dst=/work" -w /work node:24-bookworm-slim node scripts/vps-config.mjs "$@"; }
check() { docker_ready; config check; compose config --quiet; echo 'Compose корректен. Доступ через SSH-туннель или внешний HTTPS проверяется отдельно.'; }
start() {
 compose build app db-provision
 compose stop app
 compose up -d --wait --wait-timeout 180 db
 compose run --rm --no-deps db-provision
 compose up -d --no-build --wait --wait-timeout 180
}
backup() {
 docker_ready
 compose config --quiet
 umask 077
 mkdir -p backups
 vps_backup_partial=$(mktemp "$vps_root/backups/.partial-XXXXXXXX")
 trap 'rm -f "$vps_backup_partial"' 0
 trap 'exit 1' 1 2 15
 compose exec -T db pg_dump -U smena -d smena --clean --if-exists > "$vps_backup_partial"
 vps_backup_file="$vps_root/backups/butylochnitsa-$(date -u +%Y%m%dT%H%M%SZ)-$(basename "$vps_backup_partial" | sed 's/^\.partial-//').sql"
 ln "$vps_backup_partial" "$vps_backup_file"
 rm -f "$vps_backup_partial"
 trap - 0 1 2 15
 echo "Резервная копия: $vps_backup_file"
}
case "$command" in
 init) [ "$#" -eq 2 ] || { echo 'Использование: sh deploy/vps.sh init stats.ВАШ-ДОМЕН' >&2; exit 1; }; docker_ready; config init "$2"; compose config --quiet ;;
 init-external) [ "$#" -eq 2 ] || { echo 'Использование: sh deploy/vps.sh init-external stats.ВАШ-ДОМЕН' >&2; exit 1; }; docker_ready; config init-external "$2"; compose config --quiet ;;
 init-tunnel) [ "$#" -eq 1 ] || { echo 'Использование: sh deploy/vps.sh init-tunnel' >&2; exit 1; }; docker_ready; config init-tunnel; compose config --quiet ;;
 check) check ;;
 start) check; start ;;
 rebuild) check; backup; start ;;
 status) docker_ready; compose ps ;;
 compose) shift; docker_ready; compose "$@" ;;
 logs) docker_ready; compose logs --tail=100 ;;
 backup) backup ;;
 health) docker_ready; compose exec -T app node -e 'fetch("http://127.0.0.1:3000/api/health",{signal:AbortSignal.timeout(5000)}).then(async r=>{if(!r.ok||!(await r.json()).ok)process.exit(1);console.log("ok")}).catch(()=>process.exit(1))' ;;
 help) echo 'VPS: init DOMAIN | init-external DOMAIN | init-tunnel | check | start | rebuild | status | logs | health | backup | compose ARGS...' ;;
 *) echo 'Неизвестная команда. Выполните sh deploy/vps.sh help.' >&2; exit 1 ;;
esac
