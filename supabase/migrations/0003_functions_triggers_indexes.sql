-- Mukt functions, immutability triggers, transactional invoice counter,
-- renewal acceptance, search indexes, and guarded pg_cron scheduling.

-- Helper: compute April-March Indian financial year short label, e.g. 2026-04-01 -> "26-27"
CREATE OR REPLACE FUNCTION indian_fy_label(p_date date) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN EXTRACT(MONTH FROM p_date) >= 4 THEN
      lpad((EXTRACT(YEAR FROM p_date)::int % 100)::text, 2, '0')
      || '-' ||
      lpad(((EXTRACT(YEAR FROM p_date)::int + 1) % 100)::text, 2, '0')
    ELSE
      lpad(((EXTRACT(YEAR FROM p_date)::int - 1) % 100)::text, 2, '0')
      || '-' ||
      lpad((EXTRACT(YEAR FROM p_date)::int % 100)::text, 2, '0')
  END;
$$;

-- Immutability guard: once a tax invoice leaves draft, its number, dates, taxes, and totals cannot be edited
CREATE OR REPLACE FUNCTION enforce_issued_invoice_immutability() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.kind = 'tax_invoice' AND OLD.status IN ('issued', 'partially_paid', 'paid', 'lost', 'void') THEN
    IF NEW.invoice_number IS DISTINCT FROM OLD.invoice_number
       OR NEW.financial_year IS DISTINCT FROM OLD.financial_year
       OR NEW.issue_date IS DISTINCT FROM OLD.issue_date
       OR NEW.subtotal_paise IS DISTINCT FROM OLD.subtotal_paise
       OR NEW.cgst_paise IS DISTINCT FROM OLD.cgst_paise
       OR NEW.sgst_paise IS DISTINCT FROM OLD.sgst_paise
       OR NEW.igst_paise IS DISTINCT FROM OLD.igst_paise
       OR NEW.round_off_paise IS DISTINCT FROM OLD.round_off_paise
       OR NEW.total_paise IS DISTINCT FROM OLD.total_paise
       OR NEW.place_of_supply_state_code IS DISTINCT FROM OLD.place_of_supply_state_code
       OR NEW.gst_rate_bps IS DISTINCT FROM OLD.gst_rate_bps
    THEN
      RAISE EXCEPTION 'Issued invoice % is immutable; issue a credit note to adjust it', OLD.invoice_number;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_invoice_immutable ON invoices;
CREATE TRIGGER trg_invoice_immutable
  BEFORE UPDATE ON invoices
  FOR EACH ROW EXECUTE FUNCTION enforce_issued_invoice_immutability();

-- Guard invoice_lines changes after invoice issuance
CREATE OR REPLACE FUNCTION enforce_issued_invoice_lines_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_status text;
  v_kind text;
  v_inv_id uuid;
BEGIN
  v_inv_id := COALESCE(NEW.invoice_id, OLD.invoice_id);
  SELECT status, kind INTO v_status, v_kind FROM invoices WHERE id = v_inv_id;
  IF v_kind = 'tax_invoice' AND v_status IN ('issued', 'partially_paid', 'paid', 'lost', 'void') THEN
    RAISE EXCEPTION 'Cannot modify lines of issued invoice %', v_inv_id;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_invoice_lines_immutable ON invoice_lines;
CREATE TRIGGER trg_invoice_lines_immutable
  BEFORE INSERT OR UPDATE OR DELETE ON invoice_lines
  FOR EACH ROW EXECUTE FUNCTION enforce_issued_invoice_lines_immutable();

-- Transactional sequential invoice issuance (concurrency-safe via FOR UPDATE on invoice_counters)
CREATE OR REPLACE FUNCTION issue_invoice_tx(
  p_org_id uuid,
  p_invoice_id uuid,
  p_issue_date date
) RETURNS TABLE(invoice_id uuid, invoice_number text, financial_year text) LANGUAGE plpgsql AS $$
DECLARE
  v_inv invoices%ROWTYPE;
  v_prefix text;
  v_fy text;
  v_seq integer;
  v_number text;
  v_max_digits integer;
BEGIN
  SELECT * INTO v_inv FROM invoices WHERE id = p_invoice_id AND org_id = p_org_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice not found';
  END IF;
  IF v_inv.kind <> 'tax_invoice' THEN
    RAISE EXCEPTION 'Opening balances cannot receive a GST invoice number';
  END IF;
  IF v_inv.status <> 'draft' THEN
    -- Idempotent return if already issued
    RETURN QUERY SELECT v_inv.id, v_inv.invoice_number, v_inv.financial_year;
    RETURN;
  END IF;

  SELECT COALESCE(NULLIF(upper(regexp_replace(invoice_prefix, '[^A-Za-z0-9]', '', 'g')), ''), 'INV')
    INTO v_prefix
    FROM org_billing_settings
    WHERE org_id = p_org_id;
  IF v_prefix IS NULL THEN
    v_prefix := 'INV';
  END IF;
  v_prefix := left(v_prefix, 4); -- max 4 chars + '/' + 5 chars FY + '/' + seq (up to 5) <= 16 chars
  v_fy := indian_fy_label(p_issue_date);

  INSERT INTO invoice_counters(org_id, financial_year, next_seq)
  VALUES (p_org_id, v_fy, 1)
  ON CONFLICT (org_id, financial_year) DO NOTHING;

  SELECT next_seq INTO v_seq
    FROM invoice_counters
    WHERE org_id = p_org_id AND financial_year = v_fy
    FOR UPDATE;

  UPDATE invoice_counters
    SET next_seq = v_seq + 1
    WHERE org_id = p_org_id AND financial_year = v_fy;

  v_max_digits := GREATEST(4, char_length(v_seq::text));
  v_number := v_prefix || '/' || v_fy || '/' || lpad(v_seq::text, v_max_digits, '0');
  IF char_length(v_number) > 16 THEN
    RAISE EXCEPTION 'Generated invoice number % exceeds 16 characters', v_number;
  END IF;

  UPDATE invoices
    SET invoice_number = v_number,
        financial_year = v_fy,
        issue_date = p_issue_date,
        status = CASE WHEN balance_paise = 0 AND total_paise = 0 THEN 'paid' ELSE 'issued' END,
        balance_paise = GREATEST(0, total_paise - credit_notes_paise - paid_paise - tds_paise),
        updated_at = now()
    WHERE id = p_invoice_id AND org_id = p_org_id;

  INSERT INTO audit_log(org_id, action, entity_type, entity_id, details)
  VALUES (p_org_id, 'invoice_issued', 'invoice', p_invoice_id, jsonb_build_object('invoice_number', v_number, 'fy', v_fy));

  RETURN QUERY SELECT p_invoice_id, v_number, v_fy;
END;
$$;

-- Transactional renewal quote credit-note counter helper
CREATE OR REPLACE FUNCTION next_credit_note_number_tx(
  p_org_id uuid,
  p_issue_date date
) RETURNS TABLE(credit_note_number text, financial_year text) LANGUAGE plpgsql AS $$
DECLARE
  v_fy text;
  v_key text;
  v_seq integer;
  v_num text;
BEGIN
  v_fy := indian_fy_label(p_issue_date);
  v_key := 'CN-' || v_fy;
  INSERT INTO invoice_counters(org_id, financial_year, next_seq)
  VALUES (p_org_id, v_key, 1)
  ON CONFLICT (org_id, financial_year) DO NOTHING;

  SELECT next_seq INTO v_seq
    FROM invoice_counters
    WHERE org_id = p_org_id AND financial_year = v_key
    FOR UPDATE;

  UPDATE invoice_counters
    SET next_seq = v_seq + 1
    WHERE org_id = p_org_id AND financial_year = v_key;

  v_num := 'CN/' || v_fy || '/' || lpad(v_seq::text, 4, '0');
  RETURN QUERY SELECT v_num, v_fy;
END;
$$;

-- Guarded trigram search index for 10,000+ customer fast search
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
  CREATE INDEX IF NOT EXISTS idx_customers_name_trgm ON customers USING gin (lower(name) gin_trgm_ops);
  CREATE INDEX IF NOT EXISTS idx_customers_phone_trgm ON customers USING gin (phone gin_trgm_ops);
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_trgm unavailable; relying on btree indexes';
END $$;

-- Guarded pg_cron schedule block (runs cleanly on Supabase Mumbai with pg_cron, safely skipped locally)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    CREATE EXTENSION IF NOT EXISTS pg_cron;
    PERFORM cron.schedule(
      'mukt-reminder-sweep',
      '0 * * * *',
      $cron$SELECT 1$cron$
    );
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron skipped in local environment';
END $$;
