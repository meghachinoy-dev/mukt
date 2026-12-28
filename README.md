# Mukt — Pest Control CRM That Finds Lost Money

A phone-first web app (PWA) for Indian pest control companies. Every morning it shows the owner how many rupees are about to slip away across renewals, overdue invoices, missed visits, and unanswered leads, with one tap to start saving each.

*(The working product name `"Mukt"` lives in one constant: `APP_CONFIG.name` in `src/lib/config/app.ts`.)*

## Features Built
- **Today (`/today`)**: Exact `at risk` total (incl. GST, tappable breakdown), quiet `waiting on customers` line, ranked queue (order 1–5 with urgency weights `1.0 / 1.3 / 1.6 / 1.8`), snooze / call / mark lost menu, exit & count-down animations, and `Recovered this month` breakdown (`wa.me opened` vs `Cloud API sent`).
- **Customers, Sites & Contracts (`/customers`, `/customers/[id]`)**: Multi-site customers (all 8 site types), `+91` normalisation & duplicate check, 7 editable templates, full-term visit generation with Sunday/holiday shifting, mid-term future-only regeneration, free warranty complaints tracked per technician & treatment, unified timeline, JSON personal data export & anonymising delete.
- **Excel / CSV Import (`/settings/import`)**: Column auto-guess, `DD/MM/YYYY`, spaced/`0`-prefix phone cleanup, Hindi names, duplicate skip, opening balances without GST invoice numbers, and 24-hour undo keeping worked-on records. Sample files live in `/samples/`.
- **Schedule & Offline Technician Job Card (`/schedule`, `/tech`)**: Day/week views, technician filter, reassignment clash banner, gloves-on `>= 56px` targets, English & Hindi toggle, Dexie offline outbox (`Saved on phone` / `Synced`), ~200 KB photo compression, optional voice note, van product steppers with expired/low-stock warnings, customer touch signature.
- **Certificates & Audit Packs**: Auto-created on job completion, Headless Chromium HTML→PDF with embedded `Anek Latin` & `Anek Devanagari` WOFF2 fonts (crisp Hindi conjuncts), non-expiring revocable QR `/verify/[token]` (strictly no phone/price), expiring `/c/[token]`, and Commercial Audit Pack PDF (`/api/sites/[id]/audit-pack`).
- **Money (`/money`, `/pay/[token]`)**: GST invoices (`998531`, 18%, CGST/SGST or IGST, unregistered mode, Section 170 50-paise rounding), April–March sequential `<= 16`-char numbers via `issue_invoice_tx` (`FOR UPDATE`), immutable issued rows, credit notes, UPI/cash/bank/cheque/partial/explicit TDS payments, public UPI QR pay page with `"I have paid"` claim flow, ageing buckets, and accountant CSV export.
- **Renewals (`/renew/[token]`)**: Reminder schedule (`45, 30, 15, 7, 1, -7`), quote uplift (`keep`, `+5%`, `+10%`, `custom`), public page showing last year's visits/photos/certs, double-tap-safe transactional Accept cancelling pending reminders.
- **Leads & WhatsApp (`/customers?filter=leads`, `/settings/whatsapp`)**: Pipeline with first-reply timer, EN+HI paste-to-lead, public `/enquire/[token]`, official IndiaMART CRM Push API adapter (secret URL + rate limit + `UNIQUE_QUERY_ID` dedupe), HMAC-signed generic/Justdial webhook, Won→Customer+Contract conversion, `wa.me` default (`opened`), and optional Meta Cloud API with STOP opt-out, consent, 9am–8pm IST window, weekly cap, and editable Oct 2026 India INR rate card.

## Quick Local Setup (Clean Machine)

**Prerequisites**: Node.js 22+, Docker (for PostgreSQL 16), Google Chrome/Chromium (for PDF rendering and Playwright).

```bash
# 1. Install dependencies
npm install --legacy-peer-deps

# 2. Configure environment
cp .env.example .env

# 3. Start PostgreSQL 16 locally
docker run -d --name mukt-pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=mukt -p 54322:5432 postgres:16-alpine

# 4. Run versioned SQL migrations & repeatable demo seed (+ generate /samples/)
npm run db:migrate
npm run db:seed
npm run verify:seed

# 5. Build and start production server
npm run build
npm run start -- -p 3000 -H 0.0.0.0
```

Open `http://localhost:3000` and tap **Open Owner Demo**, **Open Technician Demo (English)**, or **तकनीशियन डेमो खोलें (हिंदी)**.

## Running Tests

```bash
# Unit, RLS isolation, GST concurrency (20 parallel), Hindi PDF, renewals, leads, WhatsApp, security
npm run test

# TypeScript check
npx tsc --noEmit

# Full Playwright E2E, offline airplane mode, responsive screenshots & performance benchmarks
# (requires production server running on http://localhost:3000)
npm run test:e2e
```

## Deploying to Mumbai (`bom1` / `ap-south-1`)
1. Create a Supabase project in **Mumbai (`ap-south-1`)** and apply `supabase/migrations/0001..0006.sql`.
2. Deploy to **Vercel** (`vercel.json` pins `regions: ["bom1"]`) with environment variables from `.env.example` (`DATABASE_URL`, `SESSION_SECRET`, `APP_BASE_URL`, plus optional Google OAuth, WhatsApp Cloud API, SMTP).
3. Run `npm run db:seed` only if you want the fictional Suraksha Pest Solutions demo org populated.
