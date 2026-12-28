-- Use ON CONFLICT ON CONSTRAINT invoice_counters_pkey to eliminate PL/pgSQL output parameter ambiguity
CREATE OR REPLACE FUNCTION issue_invoice_tx(
  p_org_id uuid,
  p_invoice_id uuid,
  p_issue_date date
) RETURNS TABLE(invoice_id uuid, invoice_number text, financial_year text) LANGUAGE plpgsql AS $$
#variable_conflict use_column
DECLARE
  v_inv invoices%ROWTYPE;
  v_prefix text;
  v_fy text;
  v_seq integer;
  v_number text;
  v_max_digits integer;
BEGIN
  SELECT * INTO v_inv FROM invoices i WHERE i.id = p_invoice_id AND i.org_id = p_org_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice not found';
  END IF;
  IF v_inv.kind <> 'tax_invoice' THEN
    RAISE EXCEPTION 'Opening balances cannot receive a GST invoice number';
  END IF;
  IF v_inv.status <> 'draft' THEN
    RETURN QUERY SELECT v_inv.id, v_inv.invoice_number, v_inv.financial_year;
    RETURN;
  END IF;

  SELECT COALESCE(NULLIF(upper(regexp_replace(s.invoice_prefix, '[^A-Za-z0-9]', '', 'g')), ''), 'INV')
    INTO v_prefix
    FROM org_billing_settings s
    WHERE s.org_id = p_org_id;
  IF v_prefix IS NULL THEN
    v_prefix := 'INV';
  END IF;
  v_prefix := left(v_prefix, 4);
  v_fy := indian_fy_label(p_issue_date);

  INSERT INTO invoice_counters(org_id, financial_year, next_seq)
  VALUES (p_org_id, v_fy, 1)
  ON CONFLICT ON CONSTRAINT invoice_counters_pkey DO NOTHING;

  SELECT ic.next_seq INTO v_seq
    FROM invoice_counters ic
    WHERE ic.org_id = p_org_id AND ic.financial_year = v_fy
    FOR UPDATE;

  UPDATE invoice_counters ic
    SET next_seq = v_seq + 1
    WHERE ic.org_id = p_org_id AND ic.financial_year = v_fy;

  v_max_digits := GREATEST(4, char_length(v_seq::text));
  v_number := v_prefix || '/' || v_fy || '/' || lpad(v_seq::text, v_max_digits, '0');
  IF char_length(v_number) > 16 THEN
    RAISE EXCEPTION 'Generated invoice number % exceeds 16 characters', v_number;
  END IF;

  UPDATE invoices i
    SET invoice_number = v_number,
        financial_year = v_fy,
        issue_date = p_issue_date,
        status = CASE WHEN i.balance_paise = 0 AND i.total_paise = 0 THEN 'paid' ELSE 'issued' END,
        balance_paise = GREATEST(0, i.total_paise - i.credit_notes_paise - i.paid_paise - i.tds_paise),
        updated_at = now()
    WHERE i.id = p_invoice_id AND i.org_id = p_org_id;

  INSERT INTO audit_log(org_id, action, entity_type, entity_id, details)
  VALUES (p_org_id, 'invoice_issued', 'invoice', p_invoice_id, jsonb_build_object('invoice_number', v_number, 'fy', v_fy));

  RETURN QUERY SELECT p_invoice_id, v_number, v_fy;
END;
$$;

CREATE OR REPLACE FUNCTION next_credit_note_number_tx(
  p_org_id uuid,
  p_issue_date date
) RETURNS TABLE(credit_note_number text, financial_year text) LANGUAGE plpgsql AS $$
#variable_conflict use_column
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
  ON CONFLICT ON CONSTRAINT invoice_counters_pkey DO NOTHING;

  SELECT ic.next_seq INTO v_seq
    FROM invoice_counters ic
    WHERE ic.org_id = p_org_id AND ic.financial_year = v_key
    FOR UPDATE;

  UPDATE invoice_counters ic
    SET next_seq = v_seq + 1
    WHERE ic.org_id = p_org_id AND ic.financial_year = v_key;

  v_num := 'CN/' || v_fy || '/' || lpad(v_seq::text, 4, '0');
  RETURN QUERY SELECT v_num, v_fy;
END;
$$;
