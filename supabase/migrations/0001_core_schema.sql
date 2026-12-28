-- Mukt core schema (versioned SQL migration 0001)
-- Compatible with PostgreSQL 16 (Docker / Supabase Mumbai) and PGlite.
-- Rules:
--   1. Money is stored as whole integer paise (BIGINT). Never floats.
--   2. Timestamps are UTC (TIMESTAMPTZ). Business dates are plain DATE (Asia/Kolkata).
--   3. Every business table has org_id and FORCE ROW LEVEL SECURITY (0002_rls_policies.sql).
--   4. Technician-readable tables carry ZERO price or balance columns.
--   5. Generic core entities (contracts, sites, visits, certificates, invoices) keep
--      pest-specific fields inside pest_* extension tables.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ─────────────────────────────────────────────────────────────
-- AUTH TABLES (managed by auth/session layer, not client RLS)
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS auth_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE NOT NULL,
  display_name text NOT NULL,
  locale text NOT NULL DEFAULT 'en',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS magic_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  token_hash text UNIQUE NOT NULL,
  intent text NOT NULL DEFAULT 'login' CHECK (intent IN ('login', 'signup')),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text UNIQUE NOT NULL,
  org_id uuid NOT NULL,
  member_id uuid NOT NULL,
  device_id uuid,
  role text NOT NULL CHECK (role IN ('owner', 'office', 'technician')),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ─────────────────────────────────────────────────────────────
-- ORGS (ZERO price/balance columns so technicians can safely read metadata)
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS orgs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  legal_name text,
  slug text UNIQUE NOT NULL,
  city text NOT NULL DEFAULT 'Mumbai',
  state_code text NOT NULL DEFAULT '27',
  state_name text NOT NULL DEFAULT 'Maharashtra',
  address text,
  phone text,
  email text,
  licence_number text,
  logo_svg_or_url text,
  gst_registered boolean NOT NULL DEFAULT true,
  sunday_rule text NOT NULL DEFAULT 'next_working_day'
    CHECK (sunday_rule IN ('keep', 'next_working_day', 'previous_working_day')),
  holiday_rule text NOT NULL DEFAULT 'next_working_day'
    CHECK (holiday_rule IN ('keep', 'next_working_day', 'previous_working_day')),
  default_locale text NOT NULL DEFAULT 'en' CHECK (default_locale IN ('en', 'hi')),
  is_demo boolean NOT NULL DEFAULT false,
  onboarding_completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Separate financial/integration settings table: DENY ALL to technician
CREATE TABLE IF NOT EXISTS org_billing_settings (
  org_id uuid PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE,
  gstin text,
  invoice_prefix text NOT NULL DEFAULT 'INV',
  sac_code text NOT NULL DEFAULT '998531',
  gst_rate_bps integer NOT NULL DEFAULT 1800,
  place_of_supply_rule text NOT NULL DEFAULT 'site_state'
    CHECK (place_of_supply_rule IN ('site_state', 'billing_state')),
  rounding_mode text NOT NULL DEFAULT 'section_170_half_up'
    CHECK (rounding_mode IN ('section_170_half_up', 'exact_paise')),
  upi_id text,
  upi_payee_name text,
  bank_details text,
  renewal_reminder_days integer[] NOT NULL DEFAULT ARRAY[45, 30, 15, 7, 1, -7],
  whatsapp_provider text NOT NULL DEFAULT 'wa_me'
    CHECK (whatsapp_provider IN ('wa_me', 'cloud_api', 'fake')),
  whatsapp_rate_card jsonb NOT NULL DEFAULT '{"effectiveDate":"2026-10-01","currency":"INR","market":"India","utilityInr":0.115,"marketingInr":0.8631,"authenticationInr":0.115,"serviceInr":0.115,"freeServiceMessagesPerMonth":1000,"utilityChargedInServiceWindow":true}'::jsonb,
  whatsapp_weekly_cap integer NOT NULL DEFAULT 3,
  indiamart_webhook_secret_hash text,
  generic_webhook_secret text,
  enquiry_form_token text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ─────────────────────────────────────────────────────────────
-- MEMBERS & DEVICES (technician reads self only; no money columns)
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth_users(id) ON DELETE SET NULL,
  role text NOT NULL CHECK (role IN ('owner', 'office', 'technician')),
  name text NOT NULL,
  phone text,
  email text,
  preferred_locale text NOT NULL DEFAULT 'en' CHECK (preferred_locale IN ('en', 'hi')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_members_org ON members(org_id);
CREATE INDEX IF NOT EXISTS idx_members_user ON members(user_id);

CREATE TABLE IF NOT EXISTS devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  label text NOT NULL DEFAULT 'Technician phone',
  invite_token_hash text UNIQUE,
  invite_expires_at timestamptz,
  device_secret_hash text,
  pin_hash text,
  pin_salt text,
  failed_pin_attempts integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  bound_at timestamptz,
  revoked_at timestamptz,
  last_seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_devices_org_member ON devices(org_id, member_id);

-- ─────────────────────────────────────────────────────────────
-- CUSTOMERS & SITES (ZERO price/balance columns!)
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  created_by_member_id uuid REFERENCES members(id) ON DELETE SET NULL,
  filename text NOT NULL,
  row_count integer NOT NULL DEFAULT 0,
  created_customers integer NOT NULL DEFAULT 0,
  created_sites integer NOT NULL DEFAULT 0,
  created_contracts integer NOT NULL DEFAULT 0,
  created_opening_invoices integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'undone', 'partial_undone')),
  summary_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  undone_at timestamptz,
  undo_expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name text NOT NULL,
  name_hi text,
  phone text NOT NULL,
  alt_phone text,
  email text,
  gstin text,
  billing_address text,
  billing_state_code text NOT NULL DEFAULT '27',
  notes text,
  whatsapp_opted_out boolean NOT NULL DEFAULT false,
  whatsapp_opted_out_at timestamptz,
  import_id uuid REFERENCES imports(id) ON DELETE SET NULL,
  touched_after_import boolean NOT NULL DEFAULT false,
  anonymised_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_customers_org_phone ON customers(org_id, phone);
CREATE INDEX IF NOT EXISTS idx_customers_org_name_lower ON customers(org_id, lower(name) text_pattern_ops);

CREATE TABLE IF NOT EXISTS sites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  name text NOT NULL,
  site_type text NOT NULL CHECK (site_type IN (
    'home', 'housing_society', 'restaurant', 'hotel',
    'office', 'warehouse', 'hospital', 'other'
  )),
  address text NOT NULL,
  area text,
  city text NOT NULL DEFAULT 'Mumbai',
  pincode text,
  state_code text NOT NULL DEFAULT '27',
  state_name text NOT NULL DEFAULT 'Maharashtra',
  contact_name text,
  contact_phone text,
  access_notes text,
  import_id uuid REFERENCES imports(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sites_org_customer ON sites(org_id, customer_id);

CREATE TABLE IF NOT EXISTS pest_site_details (
  site_id uuid PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  area_sqft integer,
  common_pests text[] NOT NULL DEFAULT ARRAY[]::text[],
  kitchen_count integer,
  sensitivity_notes text
);

-- ─────────────────────────────────────────────────────────────
-- LEADS (owner & office only)
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name text NOT NULL,
  phone text,
  email text,
  area text,
  city text,
  site_type text DEFAULT 'home',
  pest_type text,
  source text NOT NULL DEFAULT 'manual'
    CHECK (source IN ('manual', 'paste', 'website_form', 'webhook', 'indiamart', 'justdial_webhook')),
  external_query_id text,
  raw_message text,
  notes text,
  estimated_value_paise bigint,
  stage text NOT NULL DEFAULT 'new'
    CHECK (stage IN ('new', 'contacted', 'inspection', 'quoted', 'won', 'lost')),
  lost_reason text,
  snoozed_until date,
  first_replied_at timestamptz,
  converted_customer_id uuid REFERENCES customers(id) ON DELETE SET NULL,
  converted_contract_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_leads_org_stage ON leads(org_id, stage, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_org_ext_query
  ON leads(org_id, source, external_query_id)
  WHERE external_query_id IS NOT NULL;

-- ─────────────────────────────────────────────────────────────
-- CONTRACT TEMPLATES & CONTRACTS (owner & office only)
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS contract_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  name_hi text NOT NULL,
  service_category text NOT NULL DEFAULT 'pest_control',
  default_duration_months integer NOT NULL DEFAULT 12,
  visits_per_year integer NOT NULL DEFAULT 4,
  interval_days integer,
  warranty_months integer NOT NULL DEFAULT 0,
  default_price_ex_gst_paise bigint NOT NULL DEFAULT 0,
  default_payment_terms text NOT NULL DEFAULT 'annual_upfront'
    CHECK (default_payment_terms IN ('annual_upfront', 'semi_annual', 'quarterly', 'monthly', 'per_visit')),
  default_areas text[] NOT NULL DEFAULT ARRAY[]::text[],
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, code)
);

CREATE TABLE IF NOT EXISTS contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  template_id uuid REFERENCES contract_templates(id) ON DELETE SET NULL,
  title text NOT NULL,
  service_category text NOT NULL DEFAULT 'pest_control',
  start_date date NOT NULL,
  end_date date NOT NULL,
  visits_total integer NOT NULL DEFAULT 4,
  cadence text NOT NULL DEFAULT 'quarterly'
    CHECK (cadence IN ('fortnightly', 'monthly', 'quarterly', 'half_yearly', 'annual', 'one_time', 'custom')),
  interval_days integer,
  payment_terms text NOT NULL DEFAULT 'annual_upfront'
    CHECK (payment_terms IN ('annual_upfront', 'semi_annual', 'quarterly', 'monthly', 'per_visit')),
  price_ex_gst_paise bigint NOT NULL DEFAULT 0,
  gst_rate_bps integer NOT NULL DEFAULT 1800,
  value_incl_gst_paise bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'expired', 'renewed', 'lost', 'cancelled')),
  lost_reason text,
  snoozed_until date,
  renewed_from_contract_id uuid REFERENCES contracts(id) ON DELETE SET NULL,
  renewed_by_contract_id uuid REFERENCES contracts(id) ON DELETE SET NULL,
  accepted_renewal_at timestamptz,
  renewal_reminder_opened_at timestamptz,
  renewal_reminder_sent_at timestamptz,
  renewal_reminder_channel text CHECK (renewal_reminder_channel IN ('wa_me', 'cloud_api', 'fake')),
  waiting_on_customer boolean NOT NULL DEFAULT false,
  import_id uuid REFERENCES imports(id) ON DELETE SET NULL,
  touched_after_import boolean NOT NULL DEFAULT false,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_contracts_org_end ON contracts(org_id, end_date);
CREATE INDEX IF NOT EXISTS idx_contracts_org_customer ON contracts(org_id, customer_id);

CREATE TABLE IF NOT EXISTS pest_contract_details (
  contract_id uuid PRIMARY KEY REFERENCES contracts(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  treatment_type text NOT NULL,
  treatment_type_hi text,
  warranty_months integer NOT NULL DEFAULT 0,
  target_pests text[] NOT NULL DEFAULT ARRAY[]::text[],
  default_areas text[] NOT NULL DEFAULT ARRAY[]::text[]
);

-- ─────────────────────────────────────────────────────────────
-- PRODUCTS & BATCHES (ZERO price columns — readable by technicians)
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name text NOT NULL,
  active_ingredient text,
  registration_number text NOT NULL DEFAULT '',
  label_colour_class text NOT NULL CHECK (label_colour_class IN ('red', 'yellow', 'blue', 'green')),
  unit text NOT NULL DEFAULT 'ml',
  low_stock_threshold numeric(12, 2) NOT NULL DEFAULT 10,
  label_safety_notes text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_products_org ON products(org_id);

CREATE TABLE IF NOT EXISTS product_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  batch_number text NOT NULL,
  expiry_date date NOT NULL,
  quantity_on_hand numeric(12, 2) NOT NULL DEFAULT 0,
  in_van boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_product_batches_org_prod ON product_batches(org_id, product_id);

-- ─────────────────────────────────────────────────────────────
-- VISITS (ZERO price/balance columns — technician readable for own visits)
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  contract_id uuid REFERENCES contracts(id) ON DELETE SET NULL,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  technician_member_id uuid REFERENCES members(id) ON DELETE SET NULL,
  completed_by_member_id uuid REFERENCES members(id) ON DELETE SET NULL,
  sequence_number integer NOT NULL DEFAULT 1,
  sequence_total integer NOT NULL DEFAULT 1,
  scheduled_date date NOT NULL,
  scheduled_slot text DEFAULT 'morning',
  status text NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'in_progress', 'completed', 'missed', 'cancelled')),
  is_warranty_complaint boolean NOT NULL DEFAULT false,
  original_visit_id uuid REFERENCES visits(id) ON DELETE SET NULL,
  reassignment_clash boolean NOT NULL DEFAULT false,
  clash_note text,
  clash_resolved_at timestamptz,
  snoozed_until date,
  started_at timestamptz,
  started_lat double precision,
  started_lng double precision,
  started_location_status text DEFAULT 'not_recorded',
  completed_at timestamptz,
  completed_lat double precision,
  completed_lng double precision,
  completed_location_status text DEFAULT 'not_recorded',
  signature_data_url text,
  customer_signer_name text,
  notes text,
  client_sync_id uuid,
  synced_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_visits_org_date ON visits(org_id, scheduled_date);
CREATE INDEX IF NOT EXISTS idx_visits_org_tech ON visits(org_id, technician_member_id, scheduled_date);
CREATE INDEX IF NOT EXISTS idx_visits_org_contract ON visits(org_id, contract_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_visits_client_sync
  ON visits(org_id, client_sync_id)
  WHERE client_sync_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS pest_visit_details (
  visit_id uuid PRIMARY KEY REFERENCES visits(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  treatment_type text NOT NULL DEFAULT 'General Pest',
  treatment_type_hi text,
  areas_treated text[] NOT NULL DEFAULT ARRAY[]::text[],
  observations text,
  complaint_reason text
);

CREATE TABLE IF NOT EXISTS visit_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  visit_id uuid NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  batch_id uuid REFERENCES product_batches(id) ON DELETE SET NULL,
  quantity_used numeric(12, 2) NOT NULL,
  unit text NOT NULL,
  dilution_note text,
  client_item_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_visit_products_client_item
  ON visit_products(org_id, client_item_id)
  WHERE client_item_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS visit_media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  visit_id uuid NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('before_photo', 'after_photo', 'voice_note', 'signature')),
  mime_type text NOT NULL,
  byte_size integer NOT NULL DEFAULT 0,
  data_url text NOT NULL,
  caption text,
  client_media_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_visit_media_client_id
  ON visit_media(org_id, client_media_id)
  WHERE client_media_id IS NOT NULL;

-- ─────────────────────────────────────────────────────────────
-- CERTIFICATES (ZERO price columns — technician readable for own visits)
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS certificates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  visit_id uuid UNIQUE NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  technician_member_id uuid REFERENCES members(id) ON DELETE SET NULL,
  certificate_number text NOT NULL,
  issued_date date NOT NULL,
  next_service_date date,
  treatment_summary text NOT NULL,
  treatment_summary_hi text,
  areas_treated text[] NOT NULL DEFAULT ARRAY[]::text[],
  verify_link_token text,
  revoked_at timestamptz,
  revoke_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, certificate_number)
);

-- ─────────────────────────────────────────────────────────────
-- QUOTES, INVOICES, COUNTERS, CREDIT NOTES, PAYMENTS (owner & office only)
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  contract_id uuid NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  uplift_kind text NOT NULL CHECK (uplift_kind IN ('keep', 'plus_5', 'plus_10', 'custom')),
  price_ex_gst_paise bigint NOT NULL,
  gst_rate_bps integer NOT NULL DEFAULT 1800,
  cgst_paise bigint NOT NULL DEFAULT 0,
  sgst_paise bigint NOT NULL DEFAULT 0,
  igst_paise bigint NOT NULL DEFAULT 0,
  round_off_paise bigint NOT NULL DEFAULT 0,
  total_paise bigint NOT NULL,
  proposed_start_date date NOT NULL,
  proposed_end_date date NOT NULL,
  status text NOT NULL DEFAULT 'sent' CHECK (status IN ('draft', 'sent', 'accepted', 'declined', 'expired')),
  accepted_at timestamptz,
  declined_at timestamptz,
  decline_reason text,
  new_contract_id uuid REFERENCES contracts(id) ON DELETE SET NULL,
  new_invoice_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_quotes_org_contract ON quotes(org_id, contract_id);

CREATE TABLE IF NOT EXISTS invoice_counters (
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  financial_year text NOT NULL,
  next_seq integer NOT NULL DEFAULT 1,
  PRIMARY KEY (org_id, financial_year)
);

CREATE TABLE IF NOT EXISTS invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  site_id uuid REFERENCES sites(id) ON DELETE SET NULL,
  contract_id uuid REFERENCES contracts(id) ON DELETE SET NULL,
  kind text NOT NULL DEFAULT 'tax_invoice' CHECK (kind IN ('tax_invoice', 'opening_balance')),
  invoice_number text,
  financial_year text,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'issued', 'partially_paid', 'paid', 'lost', 'void')),
  issue_date date,
  due_date date NOT NULL,
  place_of_supply_state_code text NOT NULL DEFAULT '27',
  is_inter_state boolean NOT NULL DEFAULT false,
  gst_applied boolean NOT NULL DEFAULT true,
  sac_code text NOT NULL DEFAULT '998531',
  gst_rate_bps integer NOT NULL DEFAULT 1800,
  customer_gstin text,
  subtotal_paise bigint NOT NULL DEFAULT 0,
  cgst_paise bigint NOT NULL DEFAULT 0,
  sgst_paise bigint NOT NULL DEFAULT 0,
  igst_paise bigint NOT NULL DEFAULT 0,
  round_off_paise bigint NOT NULL DEFAULT 0,
  total_paise bigint NOT NULL DEFAULT 0,
  credit_notes_paise bigint NOT NULL DEFAULT 0,
  paid_paise bigint NOT NULL DEFAULT 0,
  tds_paise bigint NOT NULL DEFAULT 0,
  balance_paise bigint NOT NULL DEFAULT 0,
  is_from_renewal_contract boolean NOT NULL DEFAULT false,
  reminder_opened_at timestamptz,
  reminder_sent_at timestamptz,
  reminder_channel text CHECK (reminder_channel IN ('wa_me', 'cloud_api', 'fake')),
  waiting_on_customer boolean NOT NULL DEFAULT false,
  snoozed_until date,
  lost_reason text,
  import_id uuid REFERENCES imports(id) ON DELETE SET NULL,
  touched_after_import boolean NOT NULL DEFAULT false,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_invoice_number_len CHECK (invoice_number IS NULL OR char_length(invoice_number) <= 16),
  CONSTRAINT chk_opening_no_inv_num CHECK (kind <> 'opening_balance' OR invoice_number IS NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_org_number
  ON invoices(org_id, invoice_number)
  WHERE invoice_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_invoices_org_status_due ON invoices(org_id, status, due_date);
CREATE INDEX IF NOT EXISTS idx_invoices_org_customer ON invoices(org_id, customer_id);

CREATE TABLE IF NOT EXISTS invoice_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  description text NOT NULL,
  sac_code text NOT NULL DEFAULT '998531',
  quantity numeric(10, 2) NOT NULL DEFAULT 1,
  unit_price_paise bigint NOT NULL,
  taxable_paise bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_invoice_lines_inv ON invoice_lines(invoice_id);

CREATE TABLE IF NOT EXISTS credit_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  credit_note_number text NOT NULL,
  financial_year text NOT NULL,
  issue_date date NOT NULL,
  reason text NOT NULL,
  subtotal_paise bigint NOT NULL,
  cgst_paise bigint NOT NULL DEFAULT 0,
  sgst_paise bigint NOT NULL DEFAULT 0,
  igst_paise bigint NOT NULL DEFAULT 0,
  round_off_paise bigint NOT NULL DEFAULT 0,
  total_paise bigint NOT NULL,
  created_by_member_id uuid REFERENCES members(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, credit_note_number),
  CONSTRAINT chk_credit_note_len CHECK (char_length(credit_note_number) <= 16)
);

CREATE TABLE IF NOT EXISTS payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL REFERENCES invoices(id) ON DELETE RESTRICT,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  amount_paise bigint NOT NULL CHECK (amount_paise >= 0),
  tds_paise bigint NOT NULL DEFAULT 0 CHECK (tds_paise >= 0),
  mode text NOT NULL CHECK (mode IN ('upi', 'cash', 'bank', 'cheque', 'customer_claim')),
  reference_note text,
  payment_date date NOT NULL,
  status text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('pending_confirmation', 'confirmed', 'rejected')),
  confirmed_by_member_id uuid REFERENCES members(id) ON DELETE SET NULL,
  confirmed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_payments_org_inv ON payments(org_id, invoice_id);
CREATE INDEX IF NOT EXISTS idx_payments_org_date ON payments(org_id, payment_date);

-- ─────────────────────────────────────────────────────────────
-- MESSAGING, CONSENTS, ACTIVITIES, AUDIT, HOLIDAYS, JOBS, LINKS
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS message_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  key text NOT NULL,
  category text NOT NULL CHECK (category IN ('utility', 'marketing', 'authentication', 'service')),
  provider_template_name text,
  language text NOT NULL DEFAULT 'en',
  body_text text NOT NULL,
  approved_by_meta boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, key, language)
);

CREATE TABLE IF NOT EXISTS messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  customer_id uuid REFERENCES customers(id) ON DELETE SET NULL,
  lead_id uuid REFERENCES leads(id) ON DELETE SET NULL,
  entity_type text CHECK (entity_type IN ('contract', 'invoice', 'quote', 'visit', 'certificate', 'lead')),
  entity_id uuid,
  channel text NOT NULL CHECK (channel IN ('wa_me', 'cloud_api', 'fake')),
  category text NOT NULL DEFAULT 'utility' CHECK (category IN ('utility', 'marketing', 'authentication', 'service')),
  direction text NOT NULL DEFAULT 'outbound' CHECK (direction IN ('outbound', 'inbound')),
  status text NOT NULL CHECK (status IN ('opened', 'queued', 'sent', 'delivered', 'read', 'failed', 'blocked', 'received')),
  event_key text,
  body_preview text NOT NULL,
  provider_message_id text,
  estimated_cost_inr numeric(10, 4) NOT NULL DEFAULT 0,
  error_reason text,
  sent_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_org_event_key
  ON messages(org_id, event_key)
  WHERE event_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_messages_org_customer_time ON messages(org_id, customer_id, sent_at DESC);

CREATE TABLE IF NOT EXISTS consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  channel text NOT NULL DEFAULT 'whatsapp',
  category text NOT NULL DEFAULT 'utility' CHECK (category IN ('utility', 'marketing')),
  granted boolean NOT NULL DEFAULT true,
  source text NOT NULL DEFAULT 'owner_recorded',
  recorded_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  UNIQUE (org_id, customer_id, channel, category)
);

CREATE TABLE IF NOT EXISTS activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  customer_id uuid REFERENCES customers(id) ON DELETE CASCADE,
  site_id uuid REFERENCES sites(id) ON DELETE SET NULL,
  actor_member_id uuid REFERENCES members(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('call', 'visit', 'photo', 'certificate', 'invoice', 'payment', 'message', 'renewal', 'lead', 'note', 'import')),
  summary text NOT NULL,
  entity_type text,
  entity_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_activities_org_customer ON activities(org_id, customer_id, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  actor_member_id uuid REFERENCES members(id) ON DELETE SET NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_log_org_time ON audit_log(org_id, created_at DESC);

CREATE TABLE IF NOT EXISTS holidays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  holiday_date date NOT NULL,
  name text NOT NULL,
  UNIQUE (org_id, holiday_date)
);

CREATE TABLE IF NOT EXISTS jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  job_type text NOT NULL,
  unique_key text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  run_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'done', 'cancelled', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 3,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, unique_key)
);
CREATE INDEX IF NOT EXISTS idx_jobs_pending ON jobs(status, run_at);

CREATE TABLE IF NOT EXISTS public_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('pay', 'renewal_quote', 'certificate_view', 'certificate_verify', 'enquiry_form')),
  entity_id uuid,
  token_hash text UNIQUE NOT NULL,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_by_member_id uuid REFERENCES members(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_verify_no_expiry CHECK (kind <> 'certificate_verify' OR expires_at IS NULL)
);
CREATE INDEX IF NOT EXISTS idx_public_links_org_entity ON public_links(org_id, kind, entity_id);
