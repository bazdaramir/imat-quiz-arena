# Cost estimate

Date: 2026-12-11. Prices from PROVIDER-COMPARISON.md (official sites, same date). Hetzner prices are **excl. VAT**; Porkbun in USD. "Estimate" marks anything not taken directly from a price list. No exchange rate is applied — USD items are shown in USD; your card's rate and fees apply.

## 1. Three configurations

### A — Cheapest sensible production (scenarios A–B)

| Item                                              | One-time                                 | Monthly             | Notes                                                     |
| ------------------------------------------------- | ---------------------------------------- | ------------------- | --------------------------------------------------------- |
| Hetzner CX23 (2 vCPU, 4 GB, 40 GB NVMe, 20 TB)    | –                                        | €5.99               | Verified                                                  |
| Primary IPv4                                      | –                                        | €0.50               | Verified                                                  |
| Hetzner Storage Box BX11 (1 TB, off-site backups) | setup fee shown, amount not found        | €3.20               | Verified                                                  |
| Cloudflare Free (DNS, TLS, DDoS)                  | –                                        | €0                  | Verified free plan                                        |
| Cloudflare R2 (assets ≤ 10 GB)                    | –                                        | $0                  | inside free tier (Verified); budget $1 in case it changes |
| Domain .com (Porkbun)                             | $11.81 (1st year)                        | –                   | renewal $11.81/yr (Verified)                              |
| **Total**                                         | **$11.81** + Storage Box setup (unknown) | **€9.69 excl. VAT** | **≈ €116.28/yr + $11.81/yr**                              |

No provider-side server backups (rely on encrypted daily dumps to the Storage Box).

### B — Recommended initial production (scenarios A–C)

| Item                                                                | One-time                 | Monthly              | Notes                        |
| ------------------------------------------------------------------- | ------------------------ | -------------------- | ---------------------------- |
| Hetzner CX33 (4 vCPU, 8 GB, 80 GB NVMe, 20 TB)                      | –                        | €8.99                | Verified                     |
| Primary IPv4                                                        | –                        | €0.50                | Verified                     |
| Hetzner server backups (20 % of server)                             | –                        | €1.80                | Verified rule                |
| Hetzner Storage Box BX11                                            | setup (amount not found) | €3.20                | Verified                     |
| Cloudflare Free + R2 free tier                                      | –                        | €0 (budget $1)       | Verified                     |
| Domain .com                                                         | $11.81                   | –                    | renewal $11.81/yr            |
| Monitoring (self-hosted Uptime Kuma/Netdata + free external pinger) | –                        | €0                   | estimate                     |
| **Total**                                                           | **$11.81** + setup       | **€14.49 excl. VAT** | **≈ €173.88/yr + $11.81/yr** |

Why 4 vCPU/8 GB instead of 2/4: headroom for render bursts, Postgres cache, the admin dashboard and the worker role at only €3/month more; resize later without migration.

### C — Higher availability (scenarios C–D)

| Item                                                                      | Monthly                                         | Notes    |
| ------------------------------------------------------------------------- | ----------------------------------------------- | -------- |
| App server CX43 (8 vCPU, 16 GB) + IPv4 + backups 20 %                     | €16.49 + €0.50 + €3.30                          | Verified |
| DB primary CX33 (4 vCPU, 8 GB) + IPv4 + backups                           | €8.99 + €0.50 + €1.80                           | Verified |
| DB standby replica CX33 in a second location (HEL), streaming replication | €8.99 + €0.50                                   | Verified |
| Storage Box BX11 (WAL archive + dumps)                                    | €3.20                                           | Verified |
| Cloudflare Free + R2                                                      | €0 (budget $1–2)                                | Verified |
| Domain                                                                    | $11.81/yr                                       | Verified |
| **Total**                                                                 | **€44.27 excl. VAT** (≈ €531.24/yr + $11.81/yr) |          |

Option for D if shared vCPU is too noisy for the DB: CCX13 dedicated (2 vCPU, 8 GB) €36.99 in Helsinki / €43.49 in Nuremberg instead of the CX33 primary.

## 2. Scenario → configuration

| Scenario         | Config                                             | Monthly (excl. VAT) | Annual           |
| ---------------- | -------------------------------------------------- | ------------------- | ---------------- |
| A 100 / 20       | A (or B)                                           | €9.69               | €116.28 + $11.81 |
| B 1 000 / 100    | B                                                  | €14.49              | €173.88 + $11.81 |
| C 5 000 / 500    | B resized to CX43 (€16.49 + €0.50 + €3.30 + €3.20) | €23.49              | €281.88 + $11.81 |
| D 10 000 / 1 000 | C                                                  | €44.27              | €531.24 + $11.81 |

## 3. VAT and currency (examples, estimate)

If German VAT (19 %) is charged (EU consumer billing): A ≈ €11.53, B ≈ €17.24, C ≈ €52.68 per month. EU businesses with a VAT id normally use reverse charge (no VAT on the invoice); customers outside the EU are normally not charged EU VAT — the checkout decides. USD items (domain, R2 overage) depend on your card's exchange rate and fees.

## 4. Upgrade costs

| Upgrade                                | Extra per month               | When                                                        |
| -------------------------------------- | ----------------------------- | ----------------------------------------------------------- |
| CX33 → CX43 (resize, same disk family) | +€7.50 (+€1.50 backups)       | sustained CPU > 60 % or RAM > 75 %                          |
| Separate DB server CX33                | +€11.29 incl. IPv4 + backups  | scenario D or DB CPU > 50 %                                 |
| Standby replica                        | +€9.49                        | when downtime during maintenance becomes unacceptable       |
| Dedicated vCPU (CCX13) for DB          | +€28–34 vs CX33               | noisy-neighbour symptoms                                    |
| Hetzner Object Storage instead of R2   | +€6.49                        | if you want everything at one provider or R2 free tier ends |
| Second worker server for rendering     | +€6.49–9.49                   | render queue p95 > 1 s                                      |
| Cloudflare Pro                         | +$20 (annual) / $25 (monthly) | not needed for this product                                 |

## 5. Buy now vs postpone

**Buy now** (before the first real-group test, Stage 1 smoke test): one domain ($11.81) and one Hetzner CX33 + IPv4 (€9.49/month, hourly billing so you can delete it after testing). Create the free Cloudflare account and R2 bucket when the dashboard/upload work starts.

**Buy when going to production**: Storage Box BX11 (€3.20) and Hetzner backups (+€1.80).

**Postpone**: separate DB server, replica, dedicated vCPU, paid monitoring/error tracking, Cloudflare Pro, Hetzner Object Storage, email services (not needed — notifications go through Telegram), a second domain (.it).

## 6. Not included

Developer time, Telegram paid broadcasts (require ≥ 100 000 MAU; not needed), prizes, legal review of terms/privacy policy, any VPN or local Iranian services.
