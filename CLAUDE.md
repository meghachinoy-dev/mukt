# CLAUDE.md — Engineering Rules for Mukt

## Brand & Copy
- Product name lives in one constant: `APP_CONFIG.name` in `src/lib/config/app.ts`. Import it everywhere.
- Write copy like a human: no rule-of-three cadence, no "it's not X, it's Y", no choppy fragment stacks.
- Never generate doses, CIB&RC registration numbers, re-entry times, or safety/medical advice. Store strictly what the owner enters from the product label.

## Architecture
- Next.js 16.5.3 App Router, strict TypeScript, Tailwind CSS v4, PostgreSQL 16 (versioned SQL migrations in `supabase/migrations/`), Dexie IndexedDB offline outbox, Zod validation, Vitest + Playwright, headless Chromium HTML-to-PDF.
- Four tabs only: **Today**, **Customers**, **Schedule**, **Money**. Leads live inside Today and a Customers filter. Settings sits behind the avatar.
- Every business table carries `org_id` and `FORCE ROW LEVEL SECURITY`. Non-superuser role `mukt_app` enforces RLS on every request.
- **Technician zero-price rule**: No table readable by `technician` contains any price or balance column. No technician API response may include money fields.
- Money is whole integer **paise** (`bigint` in Postgres, integer `number` in JS safe up to ₹90 trillion). Never floats.
- Timestamps are UTC (`timestamptz`). Business dates are plain `DATE` in `Asia/Kolkata` (IST).
- Client-generated UUIDs for everything created offline so double sync is harmless.

## Commands
- `npm run dev` — start local dev server
- `npm run build` — production build
- `npm run start -- -p 3000 -H 0.0.0.0` — run production server
- `npm run db:migrate` — apply SQL migrations from `supabase/migrations/`
- `npm run db:seed` — run idempotent date-relative demo seed + generate `/samples/`
- `npm run test` — run Vitest unit/RLS/concurrency suite
- `npm run test:e2e` — run Playwright E2E suite
