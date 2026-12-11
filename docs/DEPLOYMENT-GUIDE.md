# Production deployment guide

Date: 2026-12-11. Target: one Hetzner Cloud VPS (Ubuntu 24.04 LTS) running the existing `docker-compose.prod.yml` [Built]. Local development (`docker compose up -d postgres redis` + `pnpm dev`) is unchanged. **Do not run any of this until the purchase plan is approved.** Placeholders in `<angle brackets>`; never commit real values.

## 1. Before you start

- Domain registered; DNS at Cloudflare (or the registrar).
- Bot created in @BotFather (docs/SETUP-BOTFATHER.md); token stored in a password manager.
- SSH key pair on the deploying machine (`ssh-keygen -t ed25519`).
- Hetzner project created; your SSH public key added to the project.

## 2. Create the server

Hetzner Console → Add server: location Nuremberg/Falkenstein (or Helsinki), image Ubuntu 24.04, type CX33, networking IPv4 + IPv6, SSH key, enable backups (+20 %), name `imat-prod-1`. Optionally attach a Hetzner Cloud Firewall: inbound TCP 22 (your IPs), 80, 443; ICMP.

## 3. Operating system and SSH

```bash
ssh root@<server-ip>
adduser --disabled-password deploy && usermod -aG sudo deploy
mkdir -p /home/deploy/.ssh && cp ~/.ssh/authorized_keys /home/deploy/.ssh/ && chown -R deploy:deploy /home/deploy/.ssh
echo 'deploy ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/deploy   # or require a password
# /etc/ssh/sshd_config.d/hardening.conf
#   PermitRootLogin no
#   PasswordAuthentication no
#   KbdInteractiveAuthentication no
systemctl restart ssh
apt update && apt -y upgrade && apt -y install ufw fail2ban unattended-upgrades
dpkg-reconfigure -plow unattended-upgrades
ufw default deny incoming && ufw allow 22/tcp && ufw allow 80/tcp && ufw allow 443/tcp && ufw enable
timedatectl set-timezone UTC
```

Optional: 2 GB swap file for render bursts on small plans.

## 4. Docker

```bash
curl -fsSL https://get.docker.com | sh      # official convenience script (Docker Engine + Compose plugin)
usermod -aG docker deploy
docker compose version
```

Note: Docker publishes ports past UFW rules; the prod Compose only publishes Caddy's 80/443 [Built] — keep it that way.

## 5. Application

```bash
sudo mkdir -p /opt/imat && sudo chown deploy: /opt/imat && cd /opt/imat
git clone https://github.com/bazdaramir/imat-quiz-arena.git app   # deploy key with read-only access
cd app && cp .env.example .env && chmod 600 .env && nano .env
```

### Environment checklist (production)

| Variable                                                               | Value                                                           |
| ---------------------------------------------------------------------- | --------------------------------------------------------------- |
| `BOT_TOKEN`, `BOT_USERNAME`                                            | from @BotFather                                                 |
| `WEBHOOK_URL`                                                          | `https://quiz.<domain>`                                         |
| `WEBHOOK_SECRET`                                                       | random ≥ 32 chars (`openssl rand -hex 32`)                      |
| `CALLBACK_HMAC_SECRET`                                                 | random ≥ 32 chars                                               |
| `SESSION_SECRET`                                                       | random ≥ 32 chars (dashboard, Stage 4)                          |
| `OWNER_TG_ID`                                                          | your numeric Telegram id                                        |
| `POSTGRES_PASSWORD`                                                    | random                                                          |
| `BOT_DOMAIN`                                                           | `quiz.<domain>` (Caddy)                                         |
| `DEFAULT_TZ`                                                           | e.g. `Europe/Rome` or `Asia/Tehran`                             |
| `LOG_LEVEL`                                                            | `info`                                                          |
| `MEDIA_DIR`                                                            | `/data/media` (until object storage is added)                   |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | R2 (Stage 2+)                                                   |
| `BACKUP_TARGET`, `BACKUP_AGE_RECIPIENT`                                | Storage Box SFTP URL; age public key (private key kept offline) |

`DATABASE_URL`/`REDIS_URL` are set by the Compose file [Built].

## 6. DNS and HTTPS

| Record         | Name   | Value           | Proxy                          |
| -------------- | ------ | --------------- | ------------------------------ |
| A              | `quiz` | `<server IPv4>` | DNS-only at first (grey cloud) |
| AAAA           | `quiz` | `<server IPv6>` | DNS-only                       |
| (later) A/AAAA | `app`  | same server     | for a Mini App                 |

Nameservers: if DNS is at Cloudflare, set the registrar's nameservers to the two Cloudflare nameservers shown in the dashboard. Propagation usually takes minutes, up to 24–48 h for nameserver changes; check with `dig +short quiz.<domain>`. Caddy obtains Let's Encrypt certificates automatically once the name resolves to the server [Built]. If you later enable the Cloudflare proxy, set SSL mode "Full (strict)" and allow Telegram's webhook ranges (149.154.160.0/20, 91.108.4.0/22) through any WAF/rate-limit rule.

## 7. Start

```bash
docker compose -f docker-compose.prod.yml --env-file .env up -d --build
docker compose -f docker-compose.prod.yml logs -f bot     # migrations + seed run on start [Built]
curl -s https://quiz.<domain>/healthz                     # {"ok":true,"db":true,"redis":true}
```

The bot registers its webhook itself (`setWebhook` with the secret token) [Built]. Import the starter bank by DM: send `samples/questions.sample.csv` with caption `/import`.

## 8. CI/CD (planned)

1. GitHub Actions on `main`: lint, typecheck, tests (Postgres + Redis services) [Built].
2. On a tag `v*`: build the image, push to GHCR (`ghcr.io/bazdaramir/imat-quiz-arena:<tag>`).
3. Deploy job (manual approval via a GitHub Environment): SSH as `deploy`, `docker compose pull && docker compose up -d`, then hit `/healthz`; fail the job if unhealthy.
   Secrets in GitHub: `DEPLOY_SSH_KEY`, `DEPLOY_HOST` only.

## 9. Backups

- Daily (03:30 UTC) dump [Built as gzip SQL]; target: `pg_dump -Fc | age -r <public key> > imat_<date>.dump.age`, upload with `rsync`/`restic` over SSH to the Storage Box, keep 14 daily / 8 weekly / 6 monthly.
- From scenario C: WAL-G or pgBackRest continuous archiving to the Storage Box (point-in-time recovery).
- Hetzner server backups (7 slots) as the machine-level fallback.
- Alert if the last successful backup is older than 26 h.

## 10. Restore test (monthly, ~15 min)

```bash
age -d -i backup-key.txt imat_<date>.dump.age > restore.dump
docker run -d --name restore-test -e POSTGRES_PASSWORD=x -p 15432:5432 postgres:16-alpine
pg_restore -h 127.0.0.1 -p 15432 -U postgres -d postgres --create restore.dump
# check row counts of users/questions/games vs production, then run the app test suite against it:
DATABASE_URL_TEST=postgres://postgres:x@127.0.0.1:15432/imat_quiz pnpm --filter @imat/bot test
docker rm -f restore-test
```

Record the date, duration and result in the runbook.

## 11. Logging and monitoring

- Logs: `docker compose logs`, json-file driver with rotation (20 MB × 5) [Built].
- Metrics: `/metrics` on the internal network [Built] → Netdata or Prometheus/Grafana; external uptime check on `https://quiz.<domain>/healthz`; alerts to a private Telegram chat.
- Watch: disk > 80 %, RAM > 85 %, CPU > 70 % for 15 min, `telegram_429_total` increasing, `games_aborted_total`, backup heartbeat.

## 12. Updates and rollback

- Update: `git pull` (or new image tag) → `docker compose up -d --build`. Migrations are additive and run automatically [Built].
- Rollback: redeploy the previous tag. Because migrations are expand-only, the previous version still runs on the newer schema. If a migration itself must be undone, restore the pre-deploy dump (take one with `docker compose exec postgres pg_dump …` before every release).
- Live games survive a restart within 2 minutes (resume from Redis) [Built]; deploy outside peak hours anyway.

## 13. Recovery from total server loss

1. Create a new server (step 2–4), restore `.env` from the password manager.
2. Restore the latest dump (step 10) into the new Postgres volume.
3. `docker compose up -d`, point DNS to the new IP (low TTL helps), verify `/healthz`. Assets are in R2 and unaffected.
   Target: RTO < 2 h, RPO ≤ 24 h (minutes once WAL archiving is enabled).
