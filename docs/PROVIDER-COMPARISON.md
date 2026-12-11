# Hosting, storage and domain provider comparison

**Research date: 2026-12-11.** Sources are the providers' own websites, fetched on that date.
Labels: **Verified** = figure read on the official page. **Summary** = taken from an extracted summary of a long page (likely right, re-check at checkout). **Not found** = the page did not show it; nothing is guessed. Prices change often — always confirm on the checkout page.

## 1. VPS providers

### 1.1 Hetzner Cloud (Germany/Finland) — recommended

Prices **excl. VAT**, monthly cap (billed hourly). Source: https://www.hetzner.com/cloud/cost-optimized/ , https://www.hetzner.com/cloud/regular-performance/ , https://www.hetzner.com/cloud/general-purpose/ , https://docs.hetzner.com/cloud/billing/faq/ , https://docs.hetzner.com/general/others/ipv4-pricing/

| Plan                     | vCPU | RAM   | NVMe   | Traffic incl. | €/month                   | Locations                          | Status   |
| ------------------------ | ---- | ----- | ------ | ------------- | ------------------------- | ---------------------------------- | -------- |
| CX23 (shared, Intel/AMD) | 2    | 4 GB  | 40 GB  | 20 TB         | **5.99**                  | NBG1, HEL1 (FSN listed for family) | Verified |
| CX33                     | 4    | 8 GB  | 80 GB  | 20 TB         | **8.99**                  | NBG1, HEL1                         | Verified |
| CX43                     | 8    | 16 GB | 160 GB | 20 TB         | **16.49**                 | NBG1, HEL1                         | Verified |
| CX53                     | 16   | 32 GB | 320 GB | 20 TB         | **29.99**                 | NBG1, HEL1                         | Verified |
| CAX11 (Arm, Ampere)      | 2    | 4 GB  | 40 GB  | 20 TB         | 6.49                      | eu-central                         | Verified |
| CPX22 (shared AMD)       | 2    | 4 GB  | 80 GB  | 20 TB         | 19.99 NBG / 16.99 HEL     | FSN/NBG/HEL                        | Verified |
| CCX13 (dedicated AMD)    | 2    | 8 GB  | 80 GB  | 20 TB         | 43.49 NBG / **36.99 HEL** | NBG/HEL/US/SIN                     | Verified |
| CCX23 (dedicated)        | 4    | 16 GB | 160 GB | 20 TB         | 86.49 NBG / 73.49 HEL     |                                    | Verified |

Extras (Verified): Primary IPv4 **€0.50/month** (IPv6 free); backups **20 % of the server price** (7 slots); snapshots €0.0143/GB-month; traffic beyond the included amount €1.00 per TB (EU). Setup fee: not found (none shown).
**Important (Verified)**: on 2026-12-11 every cloud plan page showed _"This product is currently unavailable. Please check back later."_ — availability must be checked at order time; this may be a temporary stock state.
Purchase: https://www.hetzner.com/cloud/ → Hetzner Console (https://console.hetzner.com). Account verification / country restrictions: not found on the pages read; Hetzner (a German company) is bound by EU sanctions law, so the **account holder and payment method must be eligible under its terms**.

### 1.2 OVHcloud VPS (France; EU datacentres)

Source: https://www.ovhcloud.com/en-ie/vps/ (Summary).

| Plan  | vCPU | RAM   | NVMe   | Bandwidth                   | €/month excl. VAT ("from") | Status  |
| ----- | ---- | ----- | ------ | --------------------------- | -------------------------- | ------- |
| VPS-1 | 2    | 4 GB  | 40 GB  | 500 Mbps, unlimited traffic | 3.81                       | Summary |
| VPS-2 | 4    | 8 GB  | 75 GB  | 1 Gbps, unlimited           | 7.21                       | Summary |
| VPS-3 | 6    | 12 GB | 100 GB | 2 Gbps, unlimited           | 10.40                      | Summary |
| VPS-4 | 8    | 24 GB | 200 GB | 3 Gbps, unlimited           | 19.96                      | Summary |

Daily automatic backup of the previous 24 h included (Summary); premium backup price: not found. "From" prices may require a commitment — commitment terms, setup fees and exact European locations: not found. Purchase: https://www.ovhcloud.com/en-ie/vps/

### 1.3 Contabo (Germany)

Source: https://contabo.com/en/vps/ , https://contabo.com/en/pricing (Summary; two pages showed different prices, e.g. Cloud VPS 8 €15.50 vs €12.70 — the lower one is labelled "for the first 24 months").

| Plan        | vCPU | RAM   | Storage                   | Port       | € / month incl. VAT    | Status  |
| ----------- | ---- | ----- | ------------------------- | ---------- | ---------------------- | ------- |
| Cloud VPS 4 | 4    | 8 GB  | 100 GB SSD                | 200 Mbit/s | 5.76 (24-month) / 6.40 | Summary |
| Cloud VPS 6 | 6    | 12 GB | 100 GB NVMe or 200 GB SSD | 300 Mbit/s | 7.06 / 8.30            | Summary |
| Cloud VPS 8 | 8    | 24 GB | 150 GB NVMe or 300 GB SSD | 600 Mbit/s | 12.70 / 15.50          | Summary |

"Setup fees apply to selected plans" — amounts not found. Auto Backup add-on price: not found. "Unlimited traffic*" footnote: not found. EU served from data centres in Germany (Summary). Very cheap, but shared resources are commonly oversubscribed; fine for a staging server, less predictable for latency-sensitive games. Purchase: https://contabo.com/en/vps/

### 1.4 DigitalOcean (USD; Frankfurt, Amsterdam, London)

Source: https://www.digitalocean.com/pricing/droplets (Verified, "Regular" Basic Droplets).

| Plan (slug)                    | vCPU | RAM   | SSD     | Transfer  | $/month   |
| ------------------------------ | ---- | ----- | ------- | --------- | --------- |
| s-1vcpu-2gb                    | 1    | 2 GiB | 50 GiB  | 2 000 GiB | 12.00     |
| s-2vcpu-4gb                    | 2    | 4 GiB | 80 GiB  | 4 000 GiB | **24.00** |
| s-4vcpu-8gb                    | 4    | 8 GiB | 160 GiB | 5 000 GiB | **48.00** |
| c-2 (CPU-optimized, dedicated) | 2    | 4 GiB | 25 GiB  | 4 000 GiB | 42.00     |

Backups: weekly 20 % or daily 30 % of the Droplet price (Verified). Spaces object storage $5/month incl. 250 GiB + 1 TiB egress (Verified). Taxes "applied in some countries"; setup fee not found; overage price not found. Purchase: https://www.digitalocean.com/pricing/droplets

### 1.5 Vultr

https://www.vultr.com/pricing/ returned HTTP 403 to automated fetching — **no figures verified**. Check manually if you want a fifth option.

### 1.6 Verdict

|                                                                           | Hetzner                         | OVHcloud                    | Contabo               | DigitalOcean |
| ------------------------------------------------------------------------- | ------------------------------- | --------------------------- | --------------------- | ------------ |
| 4 vCPU / 8 GB price                                                       | €8.99 + €0.50 IPv4              | ~€7.21 (Summary)            | ~€5.76–6.40 (Summary) | $48          |
| Price verified                                                            | ✓                               | partly                      | partly                | ✓            |
| Predictable performance                                                   | good (shared) / excellent (CCX) | good                        | variable              | good         |
| Private network, snapshots, API, object storage, storage box in one place | ✓                               | ✓                           | partial               | ✓            |
| EU location near Telegram DCs and Italy                                   | DE/FI                           | FR/DE/IT/PL… (not verified) | DE                    | DE/NL/UK     |

**Recommendation: Hetzner Cloud CX33 in Nuremberg or Falkenstein** (or Helsinki — same price for CX). Best verified price/performance, clear limits, cheap off-site storage at the same provider, hourly billing so you can resize. **Fallback if Hetzner shows no availability or refuses the account: OVHcloud VPS-2** (verify the price and term at checkout).

## 2. Object storage

| Service                | Price                                                                                 | Free tier                              | Egress                        | Source                                                     | Status   |
| ---------------------- | ------------------------------------------------------------------------------------- | -------------------------------------- | ----------------------------- | ---------------------------------------------------------- | -------- |
| **Cloudflare R2**      | $0.015/GB-month (new PAYG from 2027-01-01: $0.0185); Class A $4.50/M, Class B $0.36/M | 10 GB-month, 1 M Class A, 10 M Class B | **free**                      | https://developers.cloudflare.com/r2/pricing/              | Verified |
| Hetzner Object Storage | €6.49/month incl. 1 TB storage + 1 TB egress; then €0.0087/TB-hour, €1/TB egress      | —                                      | 1 TB incl.                    | https://www.hetzner.com/storage/object-storage/            | Verified |
| DigitalOcean Spaces    | $5/month incl. 250 GiB + 1 TiB egress                                                 | —                                      | 1 TiB incl.                   | https://www.digitalocean.com/pricing/spaces-object-storage | Verified |
| Backblaze B2           | $6.95/TB-month                                                                        | 10 GB                                  | 3× stored free, then $0.01/GB | https://www.backblaze.com/cloud-storage/pricing            | Verified |

**Assets → Cloudflare R2** (our ≤ 2 GB fits the free tier; free egress). **Backups → Hetzner Storage Box BX11** (1 TB €3.20/month excl. VAT, SFTP/rsync/BorgBackup/Restic, Germany or Finland, no minimum contract; one-time setup fee shown but amount not found — https://www.hetzner.com/storage/storage-box/ ) — or Backblaze B2 (~$0.07/month for 20 GB after the free 10 GB) if you want backups at a different company than the VPS.

## 3. Cloudflare

Source: https://www.cloudflare.com/plans/ (Verified): **Free plan** includes DNS, unmetered DDoS protection, CDN, Universal SSL, a free managed WAF ruleset; Pro $20/month billed annually ($25 monthly). The number of free rate-limiting rules: not found. Recommendation: Free plan for DNS (+ optional proxy). Pro is not needed.

## 4. Domain registrars

| Registrar                          | .com 1st year                                           | .com renewal | .app                       | .io                         | .it                                               | Privacy              | Source / status                                                                                         |
| ---------------------------------- | ------------------------------------------------------- | ------------ | -------------------------- | --------------------------- | ------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------- |
| **Porkbun** (USD, incl. ICANN fee) | **$11.81**                                              | **$11.81**   | $8.75 promo, renews $14.93 | $28.12 promo, renews $51.80 | not sold (not listed)                             | WHOIS privacy free   | https://porkbun.com/products/domains — Verified                                                         |
| Cloudflare Registrar               | at cost, no markup ("starting at $7.85", TLD not named) | at cost      | supported                  | not found                   | not found in TLD list                             | WHOIS redaction free | https://www.cloudflare.com/products/registrar/ — price per TLD not found; **requires Cloudflare DNS**   |
| OVHcloud (EUR excl. VAT)           | €8.49                                                   | €14.29       | —                          | —                           | €2.99 first year, renews €8.99 (Italian page)     | not found            | https://www.ovhcloud.com/en-ie/domains/tld/com/ , https://www.ovhcloud.com/it/domains/tld/it/ — Summary |
| Register.it (EUR excl. VAT)        | €62.65                                                  | €62.65       | —                          | —                           | €62.65 / renew €62.65 (shared row for .it/.com/…) | not found            | https://www.register.it/company/listino-prezzi/ — Verified                                              |
| INWX                               | $15.72 (tier 1, currency unclear)                       | —            | —                          | —                           | not listed                                        | —                    | https://www.inwx.com/en/domain/pricelist                                                                |
| Namecheap, Gandi, Aruba, NameSilo  | not found (403/404)                                     |              |                            |                             |                                                   |                      |                                                                                                         |

**.it eligibility** (Verified, https://www.nic.it/en/find-your-it/how-register): the registrant must be a citizen/resident/company of the EEA, Vatican, San Marino, Switzerland or the UK.

**Recommendation**: a **.com** at **Porkbun** ($11.81/year, same price on renewal, free WHOIS privacy) — or at Cloudflare Registrar if you move DNS to Cloudflare anyway (at-cost; check the exact .com price in the Cloudflare dashboard). Prefer a domain that matches the brand (e.g. the Exam Abad website's domain with a `quiz.` sub-domain, which costs nothing extra). Take `.it` only if an eligible EU/EEA person registers it and Italian branding matters; it adds a renewal cost and an eligibility dependency. Avoid `.io` (expensive renewals).

## 5. Payment, availability and regional restrictions

- EU/US providers must comply with sanctions law. If the team is based in Iran, the **contract holder and payment method must be legitimately eligible** under each provider's terms (for example a team member or client entity resident in the EU with an EU card). Do not open accounts with false details — it risks sudden suspension and data loss.
- Hetzner pages showed cloud plans as "currently unavailable" on the research date — check before planning a launch date; OVHcloud is the fallback.
- Prices exclude VAT where stated (Hetzner, OVHcloud, Register.it); Contabo shows prices incl. VAT; Porkbun/DO in USD. VAT depends on the billing country and whether you buy as a business (EU reverse charge) or a consumer (e.g. German 19 %). Card currency conversion fees may apply.
- Free tiers (Cloudflare, R2, B2 10 GB) can change; budget as if they were paid (COST-ESTIMATE.md).
