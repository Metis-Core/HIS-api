#!/usr/bin/env bash
# Deploy the HIS API (NestJS) to the shared droplet, next to the Midora API, as its own systemd service.
#
#   deploy/deploy.sh            build here, ship dist + production deps, merge api.env into the server .env, restart
#   deploy/deploy.sh provision  one-time: app user, folders, server-only .env keys, nginx route. Safe to re-run.
#   deploy/deploy.sh status     service state, memory and health (on the droplet and through the public IP)
#   deploy/deploy.sh logs       last 80 lines of the service log
#   deploy/deploy.sh tls        HTTPS certificate for $DOMAIN (run once its DNS A record points at the droplet)
#
# nginx serves the API for $DOMAIN (https) and, until HIS_IP_ROUTE=off, also on the droplet's IP at /his/.
# The web app (Vercel) proxies /his server-side to the API, so browsers only ever talk HTTPS to Vercel.
# The Midora API (midora-nest, :8001, api.midoraonline.com) is not touched.
set -euo pipefail

HOST="${HIS_DEPLOY_HOST:-root@159.65.94.39}"
PUBLIC_IP="${HOST#*@}"
DOMAIN="${HIS_API_DOMAIN:-test.metisanalytica.com}"
IP_ROUTE="${HIS_IP_ROUTE:-on}"
REMOTE_DIR="/opt/his-api"
DATA_DIR="/var/lib/his-api"
SERVICE="his-api"
APP_USER="his"
API_PORT=8002
NGINX_SITE="his-api"
DOMAIN_SITE="his-api-domain"
NODE_VERSION="${NODE_VERSION:-22.18.0}"

cd "$(dirname "$0")/.."
cmd="${1:-deploy}"
ssh_run() { ssh -o BatchMode=yes "$HOST" "$@"; }

health() { ssh_run "curl -sf --max-time 10 http://127.0.0.1:${API_PORT}/ -o /dev/null -w '%{http_code}\n'"; }

# Migrations run on boot, so the first start against an empty database takes longer.
wait_healthy() {
  for _ in $(seq 1 60); do
    health >/dev/null 2>&1 && return 0
    sleep 3
  done
  echo "service on :${API_PORT} did not become healthy; see: deploy/deploy.sh logs" >&2
  return 1
}

ensure_node() {
  ssh_run "NODE_VERSION=${NODE_VERSION} bash -s" <<'REMOTE'
set -euo pipefail
if [ -x /usr/local/bin/node ] && [ "$(/usr/local/bin/node -v)" = "v${NODE_VERSION}" ]; then exit 0; fi
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
base="https://nodejs.org/dist/v${NODE_VERSION}"
file="node-v${NODE_VERSION}-linux-x64.tar.xz"
curl -fsSL "$base/$file" -o "$tmp/$file"
curl -fsSL "$base/SHASUMS256.txt" -o "$tmp/SHASUMS256.txt"
(cd "$tmp" && grep " $file\$" SHASUMS256.txt | sha256sum -c -)
rm -rf "/opt/node-v${NODE_VERSION}"
tar -xJf "$tmp/$file" -C /opt && mv "/opt/node-v${NODE_VERSION}-linux-x64" "/opt/node-v${NODE_VERSION}"
ln -sfn "/opt/node-v${NODE_VERSION}/bin/node" /usr/local/bin/node
echo "node $(/usr/local/bin/node -v) installed"
REMOTE
}

provision() {
  ssh_run "REMOTE_DIR=${REMOTE_DIR} DATA_DIR=${DATA_DIR} APP_USER=${APP_USER} API_PORT=${API_PORT} NGINX_SITE=${NGINX_SITE} DOMAIN_SITE=${DOMAIN_SITE} DOMAIN=${DOMAIN} IP_ROUTE=${IP_ROUTE} bash -s" <<'REMOTE'
set -euo pipefail
id "$APP_USER" >/dev/null 2>&1 || useradd --system --create-home --home-dir "/home/$APP_USER" --shell /usr/sbin/nologin "$APP_USER"
mkdir -p "$REMOTE_DIR" "$DATA_DIR/attachments"
chown "$APP_USER:$APP_USER" "$REMOTE_DIR" && chown -R "$APP_USER:$APP_USER" "$DATA_DIR"

# Keys that only make sense on the server; re-runs keep existing values.
env="$REMOTE_DIR/.env"; touch "$env"
setkey() { grep -q "^$1=" "$env" || echo "$1=$2" >> "$env"; }
setkey NODE_ENV production
setkey PORT "$API_PORT"
setkey DB_SSL true
setkey DB_SYNCHRONIZE false
setkey DB_RUN_MIGRATIONS true
setkey TRUST_PROXY 2
setkey ATTACHMENTS_DIR "$DATA_DIR/attachments"
chown "$APP_USER:$APP_USER" "$env" && chmod 600 "$env"

# Requests by IP (and any unknown host) land here. Midora keeps its own server_name block, so it is unaffected.
if [ "$IP_ROUTE" = "off" ]; then
  ip_location='location / { return 444; }'
else
  ip_location="location /his/ {
        proxy_pass http://127.0.0.1:$API_PORT/;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Connection \"\";
        proxy_buffering off;
        proxy_read_timeout 1h;
        proxy_send_timeout 120s;
    }
    location / { return 404; }"
fi
cat > "/etc/nginx/sites-available/$NGINX_SITE" <<NGINX
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;
    client_max_body_size 25m;
    $ip_location
}
NGINX
ln -sfn "/etc/nginx/sites-available/$NGINX_SITE" "/etc/nginx/sites-enabled/$NGINX_SITE"

# The domain's server block. Once certbot has added its HTTPS block it is left alone on later runs.
site="/etc/nginx/sites-available/$DOMAIN_SITE"
if ! grep -qs 'managed by Certbot' "$site"; then
  cat > "$site" <<NGINX
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;
    client_max_body_size 25m;

    location / {
        proxy_pass http://127.0.0.1:$API_PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Connection "";
        proxy_buffering off;
        proxy_read_timeout 1h;
        proxy_send_timeout 120s;
    }
}
NGINX
fi
ln -sfn "$site" "/etc/nginx/sites-enabled/$DOMAIN_SITE"
nginx -t -q && systemctl reload nginx
echo "provisioned: user $APP_USER · $REMOTE_DIR · attachments in $DATA_DIR/attachments · .env keys: $(grep -cE '^[A-Za-z_][A-Za-z0-9_]*=' "$env")"
REMOTE
}

ensure_service() {
  ssh_run "REMOTE_DIR=${REMOTE_DIR} DATA_DIR=${DATA_DIR} SERVICE=${SERVICE} APP_USER=${APP_USER} bash -s" <<'REMOTE'
set -euo pipefail
cat > "/etc/systemd/system/${SERVICE}.service" <<UNIT
[Unit]
Description=HIS API (NestJS)
After=network-online.target
Wants=network-online.target

[Service]
User=${APP_USER}
Group=${APP_USER}
WorkingDirectory=${REMOTE_DIR}
Environment=NODE_ENV=production
ExecStart=/usr/local/bin/node --max-old-space-size=200 dist/src/main.js
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ReadWritePaths=${DATA_DIR}

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable "${SERVICE}" >/dev/null 2>&1
REMOTE
}

# api.env uses Supabase's connection names (host, port, database, user); the API reads DB_*.
# Every other KEY=value in api.env is passed through as is. Server-only keys stay on the server.
push_env() {
  [ -f api.env ] || { echo "api.env not found" >&2; exit 1; }
  local overlay; overlay="$(mktemp)"
  grep -E '^[A-Za-z_][A-Za-z0-9_]*=' api.env | sed -E \
    -e 's/^host=/DB_HOST=/' -e 's/^port=/DB_PORT=/' -e 's/^database=/DB_NAME=/' -e 's/^user=/DB_USERNAME=/' > "$overlay"
  scp -q -o BatchMode=yes "$overlay" "${HOST}:/root/his-api.overlay"
  rm -f "$overlay"
  ssh_run "REMOTE_DIR=${REMOTE_DIR} APP_USER=${APP_USER} bash -s" <<'REMOTE'
set -euo pipefail
overlay=/root/his-api.overlay; merged="$(mktemp)"; trap 'rm -f "$overlay" "$merged"' EXIT
chmod 600 "$overlay"
if [ -f "$REMOTE_DIR/.env" ]; then base="$REMOTE_DIR/.env"; cp "$base" "$REMOTE_DIR/.env.bak"; else base=/dev/null; fi
awk -F= 'NR==FNR { seen[$1]=1; next } !($0 ~ /^[A-Za-z_][A-Za-z0-9_]*=/ && ($1 in seen))' "$overlay" "$base" > "$merged"
cat "$overlay" >> "$merged"
install -m 600 -o "$APP_USER" -g "$APP_USER" "$merged" "$REMOTE_DIR/.env"
echo ".env keys: $(grep -cE '^[A-Za-z_][A-Za-z0-9_]*=' "$REMOTE_DIR/.env")"
REMOTE
}

deploy() {
  echo "==> build"
  npm run build
  stage="$(mktemp -d)"; trap 'rm -rf "$stage"' EXIT
  cp -r dist package.json package-lock.json "$stage/"
  (cd "$stage" && npm ci --omit=dev --no-audit --no-fund --loglevel=error)

  echo "==> node on droplet"
  ensure_node
  echo "==> provision (idempotent)"
  provision

  echo "==> sync"
  rsync -az --delete --exclude='.env' --exclude='.env.bak' -e ssh "$stage/" "${HOST}:${REMOTE_DIR}/"
  ssh_run "chown -R ${APP_USER}:${APP_USER} ${REMOTE_DIR}"

  echo "==> env"
  push_env
  echo "==> service"
  ensure_service
  ssh_run "systemctl restart ${SERVICE}"
  wait_healthy
  status
}

status() {
  ssh_run "printf '${SERVICE}: '; systemctl is-active ${SERVICE}; printf 'midora-nest: '; systemctl is-active midora-nest || true; ps -o rss=,cmd= -C node | awk '{printf \"%5d MB  %s %s %s\n\", \$1/1024, \$2, \$3, \$4}'; free -m | sed -n 2,3p"
  printf 'health on droplet: '; health || echo "down"
  printf 'health via http://%s/his/: ' "$PUBLIC_IP"
  curl -s --max-time 15 -o /dev/null -w '%{http_code}\n' "http://${PUBLIC_IP}/his/" || echo "unreachable"
}

logs() { ssh_run "journalctl -u ${SERVICE} -n 80 --no-pager"; }

tls() {
  local ip dns
  ip="$(ssh_run "curl -s -4 --max-time 10 https://api.ipify.org")"
  dns="$(getent ahostsv4 "$DOMAIN" | awk 'NR==1{print $1}')"
  [ "$ip" = "$dns" ] || { echo "$DOMAIN points to ${dns:-nothing}, not this droplet ($ip). Add the DNS A record and wait for it to spread." >&2; exit 1; }
  provision
  ssh_run "certbot --nginx -d ${DOMAIN} --non-interactive --agree-tos --register-unsafely-without-email --redirect && systemctl reload nginx"
  curl -fsS --max-time 20 -o /dev/null -w "https://${DOMAIN}/ -> %{http_code}\n" "https://${DOMAIN}/"
}

case "$cmd" in
  deploy) deploy ;;
  provision) provision ;;
  status) status ;;
  logs) logs ;;
  tls) tls ;;
  *) echo "usage: $0 [deploy|provision|status|logs|tls]" >&2; exit 2 ;;
esac
