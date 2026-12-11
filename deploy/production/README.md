# Production Docker Deployment

This deployment serves (replace `example.com` with your own domain in `nginx/app.conf`, `nginx/bootstrap.conf`, `docker-compose.yml`, and `deploy/runtime-config.production.js.example`):

- Client UI: `https://app.example.com`
- Admin UI: `https://admin.example.com`

Public `80`/`443` are owned by the separate edge-router nginx stack in `/opt/edge-router`.
The Attunement nginx container is app-internal HTTP only: it exposes port `80` on the external Docker network `edge_proxy` and must not publish public `80:80` or `443:443` bindings.
The FastAPI backend is reachable only on Attunement's private Compose network.
The admin hostname is additionally protected by nginx Basic Auth before the app login loads.

## VPS Setup

Run as `root` on the VPS:

```bash
apt update
apt install -y ca-certificates curl ufw fail2ban
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
. /etc/os-release
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $VERSION_CODENAME stable" > /etc/apt/sources.list.d/docker.list
apt update
apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

install -m 0755 -d /opt/attunement-insight/current
install -m 0755 -d /opt/attunement-insight/data
install -m 0700 -d /opt/attunement-insight/secrets
install -m 0755 -d /opt/attunement-insight/nginx-realip
install -m 0750 -d /opt/attunement-insight/backups
chown -R 10001:10001 /opt/attunement-insight/data
docker network inspect edge_proxy >/dev/null 2>&1 || docker network create edge_proxy

{
  docker network inspect edge_proxy --format '{{range .IPAM.Config}}{{println .Subnet}}{{end}}' \
    | awk 'NF { print "set_real_ip_from " $1 ";" }'
  printf '%s\n' 'real_ip_header X-Forwarded-For;' 'real_ip_recursive on;'
} > /opt/attunement-insight/nginx-realip/edge_proxy.conf
chown root:root /opt/attunement-insight/nginx-realip/edge_proxy.conf
chmod 0444 /opt/attunement-insight/nginx-realip/edge_proxy.conf

ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable
systemctl enable --now fail2ban
```

After confirming SSH key access works, disable password logins:

```bash
cp /etc/ssh/sshd_config /etc/ssh/sshd_config.bak
sed -i 's/^#\?PasswordAuthentication .*/PasswordAuthentication no/' /etc/ssh/sshd_config
sed -i 's/^#\?KbdInteractiveAuthentication .*/KbdInteractiveAuthentication no/' /etc/ssh/sshd_config
sed -i 's/^#\?PermitRootLogin .*/PermitRootLogin prohibit-password/' /etc/ssh/sshd_config
systemctl reload ssh
```

## Secrets

Do not place secrets in this repository, Compose YAML, image build args, or the nginx web root.

Create these files on the VPS:

```bash
printf '%s' '<add-your-openai-api-key-here>' > /opt/attunement-insight/secrets/openai_api_key
printf '%s' '<add-strong-login-password-here>' > /opt/attunement-insight/secrets/login_password
chown root:10001 /opt/attunement-insight/secrets/openai_api_key /opt/attunement-insight/secrets/login_password
chmod 0440 /opt/attunement-insight/secrets/openai_api_key /opt/attunement-insight/secrets/login_password
```

Set the non-secret username in the shell before running Compose:

```bash
export LOGIN_USERNAME='<add-login-username-here>'
export LOGIN_PASSWORD_FILE=/opt/attunement-insight/secrets/login_password
```

On the VPS, you may keep these Compose variables outside the checkout instead of exporting them for every command:

```bash
printf '%s\n' \
  'LOGIN_USERNAME=<add-login-username-here>' \
  'LOGIN_PASSWORD_FILE=/opt/attunement-insight/secrets/login_password' \
  > /opt/attunement-insight/secrets/compose.env
chown root:root /opt/attunement-insight/secrets/compose.env
chmod 0440 /opt/attunement-insight/secrets/compose.env
```

When using this file, add `--env-file /opt/attunement-insight/secrets/compose.env` to the `docker compose` commands below.

Create the admin Basic Auth password file from a bcrypt/apr1 htpasswd-compatible hash using a strong, dedicated username and password separate from the app login:

```bash
install -m 0750 -o root -g 101 -d /opt/attunement-insight/nginx-auth
printf '%s:%s\n' '<add-dedicated-admin-basic-auth-username-here>' '<add-htpasswd-hash-here>' > /opt/attunement-insight/nginx-auth/admin.htpasswd
chown root:101 /opt/attunement-insight/nginx-auth/admin.htpasswd
chmod 0440 /opt/attunement-insight/nginx-auth/admin.htpasswd
```

## Edge Router

Attunement does not terminate TLS, request certificates, redirect HTTP to HTTPS, or bind public ports.
Those responsibilities belong to the edge-router stack in `/opt/edge-router`.

The edge-router should route these public hostnames to the Attunement nginx container over the external Docker network named `edge_proxy`:

- `app.example.com`
- `admin.example.com`

The Attunement Compose project connects only its nginx service to `edge_proxy`.
The backend stays on the unpublished `private` network and is reachable only from Attunement nginx.
The `private` network must still allow outbound egress so the backend can call OpenAI APIs; do not set it to Docker `internal: true`.

Attunement nginx restores the public client IP from `/opt/edge-router` before applying `limit_req`.
Regenerate `/opt/attunement-insight/nginx-realip/edge_proxy.conf` after recreating `edge_proxy` or changing its subnet:

```bash
{
  docker network inspect edge_proxy --format '{{range .IPAM.Config}}{{println .Subnet}}{{end}}' \
    | awk 'NF { print "set_real_ip_from " $1 ";" }'
  printf '%s\n' 'real_ip_header X-Forwarded-For;' 'real_ip_recursive on;'
} > /opt/attunement-insight/nginx-realip/edge_proxy.conf
chown root:root /opt/attunement-insight/nginx-realip/edge_proxy.conf
chmod 0444 /opt/attunement-insight/nginx-realip/edge_proxy.conf
```

The edge-router proxy config for these hostnames must pass the forwarding headers through to Attunement nginx:

```nginx
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $scheme;
```

From `/opt/attunement-insight/current/deploy/production` on the VPS:

```bash
docker compose config
docker compose up -d --build
docker compose exec nginx nginx -t
docker compose exec nginx nginx -T | grep -E 'real_ip_header|set_real_ip_from|limit_req_zone'
```

## Renewal

Certificate renewal is handled by `/opt/edge-router`.
Do not install an Attunement Certbot job for these hostnames.

Install the daily data backup helper:

```bash
install -o root -g root -m 0755 scripts/backup-data.sh /usr/local/sbin/attunement-insight-backup-data
```

Add this cron entry:

```cron
43 2 * * * /usr/local/sbin/attunement-insight-backup-data
```

## Verification

```bash
docker compose ps
docker compose exec backend python -c "from urllib.request import urlopen; print(urlopen('http://127.0.0.1:8000/health').read().decode())"
curl -I http://app.example.com
curl -I https://app.example.com
curl -I https://admin.example.com
curl -I https://app.example.com/health
curl -I https://app.example.com/.env
curl -I https://app.example.com/server.py
curl -I https://app.example.com/requirements.txt
curl -I https://app.example.com/admin
curl -I https://app.example.com/admin-api.js
curl -I https://app.example.com/admin-evidence.js
curl -I --max-time 8 http://app.example.com:8000/health
curl -sS -D - -o /dev/null -H 'Origin: https://evil.example' https://app.example.com/scenarios
curl -sS -D - -o /dev/null -H 'Content-Type: application/json' --data '{"session_id":"probe","message":"hi","history":[]}' https://app.example.com/coach-chat
```

Expected results:

- `/health` reports `"openai": {"ready": true, ...}`.
- Public HTTP redirects to HTTPS with `301`.
- Client and admin pages load over HTTPS.
- Public `/health` returns `403`; backend health remains available inside the private Compose network.
- Admin returns `401` before nginx Basic Auth credentials are provided, then shows the app login.
- Sensitive file probes return `403` or `404`.
- Learner-host admin paths return `404`.
- Unauthenticated app API probes return `401`.
- Untrusted CORS origins do not receive an `Access-Control-Allow-Origin` response header.
- Port `8000` is not reachable from outside the VPS.
- Repeated failed `/auth/login` requests are rate-limited with `429`, and Attunement nginx logs show the public client IP rather than only the edge-router container IP.

Also verify deployment hygiene:

```bash
find /opt/attunement-insight/current -maxdepth 2 -name '.env*' -print
docker compose exec nginx sh -c "find /usr/share/nginx/html -maxdepth 2 -name '.env*' -print"
stat -c '%a %n' /opt/attunement-insight/secrets/openai_api_key /opt/attunement-insight/secrets/login_password /opt/attunement-insight/nginx-auth/admin.htpasswd
```

Expected results:

- No real `.env` file is present in the deployment checkout or nginx web root.
- Production secret files and `admin.htpasswd` remain mode `440`.
