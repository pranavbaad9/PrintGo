# PrintGo Production Cloud Deployment Guide

Move off free/hobby PaaS tiers (Render cold starts + Vercel cross-origin split) onto a dedicated, always-on container stack on any Ubuntu 22.04/24.04 VPS (AWS EC2, DigitalOcean Droplet, Hetzner Cloud, or Azure/GCP VM) backed by object storage and automated backups.

## Architecture Overview

- **Caddy Reverse Proxy (`:80`, `:443`):** Automatic Let's Encrypt TLS certificates, HTTP/2, WebSocket pass-through, `60MB` upload cap, and zero-CORS same-origin routing:
  - `https://app.yourdomain.com` -> Customer Mobile + Kiosk + Franchisee Portal (`frontend`) + `/api`, `/socket.io`
  - `https://admin.yourdomain.com` -> Global Superadmin Portal (`superadmin`) + `/api`, `/socket.io`
  - `https://api.yourdomain.com` -> Direct Backend API + Cashfree Webhooks + Raspberry Pi Fleet WebSockets (`backend`)
- **Backend (`backend:5000`):** Always-on Node 20 container (`zero cold starts`), PostgreSQL health checks, graceful `SIGTERM` drain, Redis BullMQ queues, S3/R2 object storage.
- **PostgreSQL 15 & Redis 7:** Bound strictly to the private Docker network with health checks, Redis AOF persistence (`--appendonly yes`), and daily `pg_dump` backups.
- **Raspberry Pi Fleet (`printer-agent`):** Runs as a `systemd` service (`printgo-agent.service`) connecting over persistent WSS to `https://api.yourdomain.com`.

---

## Step-by-Step Setup

### 1. Provision Server & DNS
1. Provision a Linux VM (minimum **2 vCPU / 4 GB RAM**, Ubuntu 24.04 LTS) with Docker & Docker Compose v2 installed.
2. Open firewall ports **22** (SSH), **80** (ACME HTTP), and **443** (HTTPS). Keep `5432` and `6379` closed externally.
3. Point DNS `A` records for `app`, `admin`, and `api` subdomains to the VM's public IP.

### 2. Configure Production Environment
```bash
git clone <your-repo-url> /opt/printgo
cd /opt/printgo/deploy
cp .env.prod.example .env
chmod 600 .env
nano .env
```
Fill in strong secrets (`openssl rand -hex 64` for `JWT_SECRET`), Cashfree production credentials, and Cloudflare R2 / AWS S3 credentials (`AWS_S3_BUCKET`, `S3_ENDPOINT`, `S3_PUBLIC_URL`).

### 3. Launch Stack
```bash
docker compose --env-file .env -f docker-compose.prod.yml up -d --build
docker compose --env-file .env -f docker-compose.prod.yml ps
```
Verify readiness:
```bash
curl https://api.yourdomain.com/api/health
```

### 4. Bootstrap First Superadmin & Disable Auto-Seed
Run once cleanly after first boot (or set `AUTO_SEED_ADMIN=true` once and immediately flip back to `false`):
```bash
docker compose --env-file .env -f docker-compose.prod.yml exec backend node seed_superadmin.js
```

### 5. Configure Cashfree Webhook & Return URL
In your Cashfree Production Merchant Dashboard:
- Webhook URL: `https://api.yourdomain.com/api/payments/webhook/cashfree`

### 6. Schedule Daily PostgreSQL Backups
```bash
chmod +x /opt/printgo/deploy/scripts/backup-db.sh
(crontab -l 2>/dev/null; echo "30 2 * * * /opt/printgo/deploy/scripts/backup-db.sh >> /var/log/printgo-backup.log 2>&1") | crontab -
```

### 7. Point Raspberry Pi Kiosks to Production API
In `/opt/printgo/printer-agent/.env` on each Pi:
```env
BACKEND_URL=https://api.yourdomain.com
MACHINE_KEY=<machine-key-from-superadmin>
PRINTER_NAME=<cups-printer-name>
```
Install and start via `sudo ./setup_pi.sh`.
