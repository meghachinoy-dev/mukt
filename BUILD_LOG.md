# BUILD_LOG.md — Mukt Build Journal

## Phase 1: Foundation — 2026-12-28T04:24Z
- **Built**:
  - Scaffolded Next.js 16.5.3 (App Router, strict TypeScript, Tailwind CSS v4) with brand constant `APP_CONFIG.name = "Mukt"` in `src/lib/config/app.ts`.
  - Downloaded variable WOFF2 `Anek Latin` and `Anek Devanagari` fonts into `public/fonts/` (384 KB) and installed `fonts-lohit-deva` + verified `poppler-utils` for offline Hindi Chromium PDFs.
  - Started local Docker PostgreSQL 16.16 (`mukt-pg` on port `54322`).
  - Wrote versioned migrations `0001_core_schema.sql` (29 core tables + 3 pest extension tables + auth tables), `0002_rls_policies.sql` (`mukt_app` non-superuser `FORCE ROW LEVEL SECURITY` with zero-price technician table separation), and `0003_functions_triggers_indexes.sql` (immutability triggers, `issue_invoice_tx`, `pg_trgm` indexes, guarded `pg_cron`).
  - Implemented email magic link sign-in/signup (Google button hidden without credentials), technician single-use device invite QR, 6-digit scrypt PIN binding with 5-attempt lockout & instant revocation, and one-tap Demo logins.
  - Built repeatable date-relative seed for **Suraksha Pest Solutions** (120 customers, 80 contracts, 6 renewals at risk, 9 overdue invoices, 2 missed visits, 3 unassigned tomorrow, 10 leads, 8 products) + **Shakti Pest Control** (Company B), plus `/samples/clean-import.*`, `/samples/messy-200-import.*`, and `/samples/messy-200-expected.json` (185 unique customers, 15 duplicates, expected At-Risk = ₹4,03,500).
  - Built design system tokens (`globals.css`), 4-tab `AppShell` (`Today`, `Customers`, `Schedule`, `Money`, Settings behind avatar), `CommandPalette`, PWA manifest + `sw.js`, and landing page.
- **Decisions & Pivots**:
  - Docker Hub pulled `postgres:16-alpine` in 10s, so real PostgreSQL 16 is primary (no PGlite fallback needed in VM).
  - Disabled `cacheComponents` in `next.config.ts` for real-time dynamic CRM routes; kept `X-Robots-Tag: noindex` headers on public token routes.
  - Installed `vite` and `@types/node@^22` with `--legacy-peer-deps` to satisfy `vitest@5.1.2` + `eslint-config-next`.
  - Moved `org_billing_settings` out of `orgs` so technician-readable tables carry zero price/balance columns.
- **Tests Run & Result**:
  - `npm run db:migrate && npm run db:migrate` -> exit 0 (idempotent)
  - `npm run db:seed && npm run db:seed` -> exit 0 (idempotent)
  - `npm run test` -> **2 files, 12 tests passed** (`rls.test.ts` 8/8, `auth.test.ts` 4/4)
  - `npx tsc --noEmit` -> exit 0
- **Remaining**: Phases 2–7.

## Phase 2: The Core Loop — 2026-12-28T04:31Z
- **Built**:
  - Added migration `0004_drop_plaintext_cert_token.sql` removing plaintext `verify_link_token` from `certificates` so public tokens are stored hashed only in `public_links`.
  - Pure domain modules written & tested first: `dates.ts` (IST business dates, Jan 31 clamping, leap years, Sunday/holiday shifting, mid-term future-only regeneration), `today.ts` (exact At-Risk formula, urgency weights `1.0/1.3/1.6/1.8`, ranked queue 1–5, `waiting on customers`, snooze preservation, `Recovered this month` with no double counting), `import-parser.ts` (column auto-guess, `DD/MM/YYYY`, spaced/`0`-prefix phones, Hindi names, duplicates, opening balances without GST invoice numbers).
  - Created `MessageProvider` (`WaMeProvider`, `CloudApiProvider`, `FakeProvider` with compliance guardrails), `today-service.ts`, and APIs: `/api/today`, `/api/customers`, `/api/customers/[id]`, `/api/contracts`, `/api/contracts/[id]`, `/api/visits/warranty`, `/api/import`, `/api/import/sample`, `/api/import/[id]/undo`, `/api/renewals/send`, `/api/money/remind`, `/api/templates`, `/api/leads`, `/api/settings`.
  - Switched `/api/customers` overdue sum subquery to explicit IST date parameter (`todayIST()`).
  - Built UI for `/today` (hero tabular `₹X,XX,XXX at risk`, count-down animation, breakdown modal, ranked queue, 180ms exit animation, snooze/call/mark lost menu, Recovered breakdown, toast links), `/customers` (All/Leads/Renewals/Overdue tabs + duplicate-checked add), `/customers/[id]` (multi-site, contracts, warranty complaint counts, certs, invoices, timeline), `/settings/import` (upload/sample, mapping, inline error editing, 24h undo), and `/settings` (company GST defaults, holidays, Sunday rules, technicians, invite QR & device revoke).
- **Tests Run & Result**:
  - `npm run db:migrate && npm run db:seed` -> exit 0
  - `npm run test` -> **5 files, 20 tests passed** (`rls.test.ts` 8/8, `auth.test.ts` 4/4, `dates.test.ts` 5/5, `today.test.ts` 2/2, `import.test.ts` 1/1 matching `samples/messy-200-expected.json` ₹4,03,500 exactly)
  - `npx tsc --noEmit` -> exit 0
- **Remaining**: Phases 3–7.

## Phase 3: The Field (`operator-demo`) — 2026-12-28T04:35Z
- **Built**:
  - Dexie IndexedDB offline layer (`src/lib/offline/db.ts`, `compress.ts` ~200 KB JPEG, `sync-engine.ts` idempotent device UUIDs).
  - Runtime zero-price guard `assertNoPriceFields` (`src/lib/security/assert-no-prices.ts`) enforced on all `/api/technician/*` responses.
  - Headless Chromium PDF renderer (`src/lib/pdf/render-pdf.ts`, `certificate-html.ts`) embedding bundled `Anek Latin` & `Anek Devanagari` WOFF2 fonts + inline SVG QR pointing to freshly minted non-expiring hashed `/verify/[token]` links.
  - APIs: `/api/schedule` (day/week, tech filter, assign, reschedule, create, clash resolution), `/api/technician/jobs`, `/api/technician/sync` (idempotent duplicate replay, reassignment clash preservation, auto-certificate creation), `/api/products`, `/api/certificates/[id]/pdf?lang=en|hi|bilingual`, `/api/certificates/[id]/share`, `/api/certificates/[id]/revoke`.
  - UI: `/schedule`, `/tech` (gloves-on `>= 56px` targets, EN/HI toggle, *My Next Job*, Navigate/Call/Start, before/after photos, treatment & area chips, van product steppers with expired/low-stock warnings, optional voice note, signature pad, `Saved on phone` / `Synced` status), `/settings/products`, public non-expiring `/verify/[token]` (strictly no phone or price), public expiring `/c/[token]`.
- **Tests Run & Result**:
  - `npx vitest run tests/unit/offline-sync.test.ts` -> **3/3 passed** (including Headless Chromium bilingual Hindi PDF rendered & verified visually via `pdftoppm` + `view_file`: all conjuncts `महालक्ष्मी अपार्टमेंट्स`, `सेवा प्रमाणपत्र`, `मध्यम विषैला` joined cleanly).
  - `npx tsc --noEmit` -> exit 0.
- **Git Tag**: `operator-demo` created on Phase 3 commit. (Full Playwright airplane-mode browser E2E runs against live production server after Phases 4–7 assemble the full build.)
- **Remaining**: Phases 4–7.

## Phase 4: The Money — 2026-12-28T04:38Z
- **Built**:
  - Migrations `0005_fix_invoice_tx_ambiguity.sql` and `0006_fix_on_conflict_ambiguity.sql` fixing PL/pgSQL `financial_year` ambiguity using `#variable_conflict use_column` and `ON CONFLICT ON CONSTRAINT invoice_counters_pkey`.
  - APIs: `/api/invoices` (GET ageing buckets `not_due`, `1_30`, `31_60`, `61_90`, `90_plus`, `draft`, `claims`; POST draft/issued), `/api/invoices/[id]/issue`, `/api/invoices/[id]/payments` (UPI/cash/bank/cheque, partial, explicit TDS without assumed rate/section), `/api/invoices/[id]/credit-notes`, `/api/invoices/[id]/pdf` (Headless Chromium GST invoice / bill of supply PDF), `/api/invoices/export.csv` (accountant export), `/api/payments/[id]/confirm`, `/api/public/pay/[token]` (records `"I have paid"` claims).
  - UI: `/money` (`MoneyClient` with ageing bar, pending customer claims banner, 1-tap Issue, 2-tap Record payment/TDS, Credit notes, Reminders, PDF, CSV export) and public expiring `/pay/[token]` (`upi://pay` QR, Pay button, copyable UPI ID, `"I have paid"` form).
- **Tests Run & Result**:
  - `npm run db:migrate` -> exit 0
  - `npx vitest run tests/unit/gst.test.ts` -> **8/8 passed** (intra-state CGST/SGST, inter-state IGST, unregistered zero-tax, Section 170 50-paise rounding, credit note/TDS balance, 1 April FY rollover, DB immutability trigger, and **20 concurrent `issue_invoice_tx` calls producing 20 sequential `SHK/27-28/0001..0020` numbers with zero duplicates and zero gaps**).
  - `npx tsc --noEmit` -> exit 0
- **Remaining**: Phases 5–7.

## Phase 5: The Renewal — 2026-12-28T04:40Z
- **Built**:
  - `src/lib/server/renewal-service.ts` (`acceptRenewalQuoteInTx` locking quote row `FOR UPDATE` so concurrent double-taps create exactly 1 contract, 1 set of visits, and 1 first invoice flagged `is_from_renewal_contract = true`, and cancel all pending renewal reminder jobs).
  - Public expiring `/renew/[token]` (`PublicRenewClient` + `/api/public/renew/[token]`) displaying prior year visits, photos, certificates, new term GST breakdown, one prominent Accept button, and subtle Decline button.
  - Independent SQL verification script `scripts/verify-seed-math.ts`.
- **Fixes Made**:
  - Cast `proposed_start_date::text` and `proposed_end_date::text` in `renewal-service.ts` and `renew/[token]/page.tsx` to avoid `pg` returning JS `Date` objects.
  - Fixed seed `recPayDate` to `today` so both reminded overdue invoices (`SRK/26-27/0011` ₹35,400 `wa_me` and `SRK/26-27/0012` ₹23,600 `cloud_api`) were overdue prior to payment, bringing `Recovered this month` to **₹2,36,000** (`₹2,12,400` `wa.me` + `₹23,600` Cloud API).
- **Tests Run & Result**:
  - `npx vitest run tests/unit/renewals.test.ts` -> **2/2 passed** (concurrent double-tap Accept creates 1 contract, 1 invoice with `is_from_renewal_contract = true`, 0 pending reminder jobs).
  - `npm run verify:seed` -> **MATCH**: At-Risk = `₹2,69,710`, Recovered = `₹2,36,000`.
  - `npx tsc --noEmit` -> exit 0.
- **Remaining**: Phases 6–7.

## Phase 6: Leads & WhatsApp — 2026-12-28T04:42Z
- **Built**:
  - Rate limiter (`src/lib/security/rate-limit.ts`).
  - Leads APIs & UI: `/api/leads/[id]`, `/api/leads/[id]/convert` (converts Won lead into Customer + Site + Contract + Visits + Draft invoice with zero retyping), public `/enquire/[token]` (`PublicEnquireClient` + `/api/public/enquire/[token]`).
  - Official IndiaMART Push API adapter `/api/webhooks/indiamart/[secret]` (long secret URL hash check, rate limit, `UNIQUE_QUERY_ID` deduplication, HTTP 200 on accepted/deduped leads).
  - Signed generic & Justdial webhook `/api/webhooks/leads/[secret]` (HMAC-SHA256 `X-Mukt-Signature`).
  - Official WhatsApp Cloud API webhook `/api/webhooks/whatsapp` (verification challenge, delivery statuses, inbound `STOP` opt-out cancelling pending reminder jobs).
  - Job processor `/api/jobs/run` enforcing `event_key` deduplication, consent, STOP, 09:00–20:00 IST window, and weekly cap.
  - Honest WhatsApp/IndiaMART Settings UI (`/settings/whatsapp` + `WhatsAppSettingsClient`) with editable Meta Oct 2026 India INR rate card.
- **Tests Run & Result**:
  - `npx vitest run tests/unit/leads.test.ts tests/unit/whatsapp.test.ts` -> **6/6 passed**
  - `npx tsc --noEmit` -> exit 0
- **Remaining**: Phase 7 (Launch, audits, security suite, production build, E2E & visual QA, perf benchmark, final report).

## Phase 7: Launch — 2026-12-28T04:59Z
- **Built**:
  - Commercial site Audit Pack PDF (`/api/sites/[id]/audit-pack`) compiling every completed visit report and product usage log for a chosen date range via Headless Chromium.
  - First-run onboarding checklist (`/onboarding`, `OnboardingClient`, `/api/onboarding`).
  - Customer personal data JSON export (`/api/customers/[id]/export`) and anonymising delete (`/api/customers/[id]/delete`, keeping statutory GST invoices locked while writing audit trail).
  - Security test suite (`tests/unit/security.test.ts`), Playwright E2E suite (`playwright.config.ts`, `tests/e2e/full-flows.spec.ts`), and throttled Android + 10k-customer benchmark (`tests/e2e/performance.spec.ts`).
  - Updated `README.md` with clean-machine setup, test commands, and Mumbai deployment steps.
- **QA & Bugfixes Found During Visual & E2E Review**:
  - `src/app/api/auth/verify-magic/route.ts`: computed redirect origin from `APP_BASE_URL` / forwarded headers instead of `0.0.0.0`.
  - `src/app/api/payments/[id]/confirm/route.ts`, `src/app/api/invoices/[id]/payments/route.ts`, `src/app/api/invoices/[id]/credit-notes/route.ts`: added explicit `::bigint` casts to prevent `inconsistent types deduced for parameter`.
  - `public/sw.js` (`mukt-shell-v2`): precache only public shell assets (`/`, manifest, icons) to eliminate spurious unauthenticated 401s on install.
  - `src/components/CustomerDetailClient.tsx`: fixed double-fetch `"Loading customer…"` flash by using functional `setCSiteId` update and removing `cSiteId` from `load` deps.
  - `src/app/renew/[token]/page.tsx`: added `Round off` row when `round_off_paise !== 0` so `Subtotal + GST + Round off = Total` (`₹40,677.97 + ₹7,322.04 - ₹0.01 = ₹48,000`).
  - `src/components/TodayClient.tsx`: wrapped queue row titles (`leading-snug break-words`) so long titles like `"3 visits tomorrow have no technician"` do not clip mid-word at 360px.
  - `src/lib/i18n/en.ts`, `src/lib/i18n/hi.ts`, `src/components/TechJobCardClient.tsx`: corrected Hindi visit sequence order (`"4 में से 2"` instead of `"2 में से 4"`), translated slot names (`morning`→`सुबह`, `afternoon`→`दोपहर`, `evening`→`शाम`, `anytime`→`कभी भी`), guarded nullable `scheduledSlot`, and showed Hindi customer/treatment names on completed rows.
- **Tests Run & Result**:
  - `npx tsc --noEmit` -> exit 0
  - `npm run test` -> **11 files, 42/42 tests passed** (8.23s; includes RLS, auth, dates, Today ranking, messy 200-row import, offline sync + bilingual Hindi PDF via Headless Chromium, GST + 20 concurrent invoice issuances, renewal double-tap idempotency, leads, WhatsApp guardrails, security suite)
  - `npm run build` -> exit 0 (Next.js 16.5.3 Turbopack, 67 routes, compiled in 985ms + 3.7s TS)
  - `npm run db:seed && npm run test:e2e` -> **4/4 passed** (16.0s; zero console/page errors, zero horizontal overflow at 360, 375, 768, and 1440 px)
  - Measured performance (`tests/e2e/performance.spec.ts`): throttled Android `/today` usable **`421 ms`** (< 2.5 s), in-page tap response **`21 ms`** (< 100 ms), 10,000-customer search query latency **`8 ms`** (< 200 ms)
  - `npm run db:seed && npm run verify:seed` -> **MATCH**: At-Risk = `₹2,69,710` (6 renewals, 9 overdue invoices, 2 missed visits, 3 unassigned tomorrow, 1 fresh lead, 1 older lead); Recovered = `₹2,36,000` (`₹2,12,400` `wa.me` opened + `₹23,600` Cloud API sent; renewal contract's own ₹44,250 invoice excluded)
  - Visual QA: inspected refreshed `today-360.png`, `tech-hi-360.png`, `renew-375.png` (plus prior pass on `today-768.png`, `today-1440.png`, `tech-en-360.png`, `customers-360.png`, `schedule-360.png`, `money-375.png`, `settings-360.png`, `pay-375.png`, `verify-360.png`) and Hindi PDF render (`.data/hindi-cert-page-1.png`).
  - Live endpoint checks on production server (`http://localhost:3000`): `/`, `/pay/suraksha-demo-pay-001`, `/renew/suraksha-demo-renew-001`, and `/verify/suraksha-demo-verify-001` all returned HTTP 200, with `X-Robots-Tag: noindex, nofollow, noarchive` and `Cache-Control: no-store` on `/verify/*`.
- **Deployment Status**: No cloud deploy tokens (Vercel, Netlify, Cloudflare, Supabase) were available in this VM. Production build is running live as a background daemon at `http://localhost:3000` (bookmarked in preview), with `vercel.json` (`bom1`), `netlify.toml`, `supabase/config.toml`, and `.env.example` ready for cloud deployment.
